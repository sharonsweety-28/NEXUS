// Spoken guidance for riders, using the phone's built-in text-to-speech (Web Speech API).
// Nothing is downloaded or sent anywhere.
//
// Keeping speech in step with the ride:
// - Only one message plays at a time, and at most one waits. A newer message replaces the
//   waiting one instead of piling up behind it.
// - A waiting message is dropped if it has gone stale (older than maxAge seconds, or its
//   valid() check says it no longer applies, e.g. the turn has already been passed).
// - Urgent messages (an ambulance behind you, "turn left now") cut in front of everything.

const STORE = "sangam-voice";

export class Voice {
  constructor() {
    this.supported = typeof window !== "undefined" && "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;
    this.on = this.supported && localStorage.getItem(STORE) === "1";
    this.said = new Map(); // key -> time spoken (ms)
    this.voice = null;
    this.current = null; // the message being spoken
    this.next = null; // the one message waiting
    this.rate = 0.95;
    this.log = []; // last phrases, for checking
    this.dropped = []; // stale phrases that were never spoken, for checking
    if (this.supported) {
      const pick = () => {
        const vs = speechSynthesis.getVoices();
        // Prefer an Indian English voice, then any English one.
        this.voice = vs.find((v) => /en[-_]IN/i.test(v.lang)) || vs.find((v) => /^en/i.test(v.lang)) || null;
      };
      pick();
      speechSynthesis.addEventListener?.("voiceschanged", pick);
    }
  }

  setOn(on) {
    this.on = this.supported && on;
    localStorage.setItem(STORE, this.on ? "1" : "0");
    if (!this.on && this.supported) { this.next = null; this.current = null; speechSynthesis.cancel(); }
  }

  busy() {
    // Some browsers miss the "end" event; trust the engine if it says it's idle.
    if (this.current && !speechSynthesis.speaking && !speechSynthesis.pending) this.current = null;
    return !!this.current;
  }

  // key: what this is about (the same key is not repeated within `again` seconds).
  // valid: optional check run just before speaking a message that had to wait.
  // maxAge: seconds a message may wait before it is too late to say.
  say(text, { key = text, urgent = false, again = 60, valid = null, maxAge = 4 } = {}) {
    if (!this.on || !text) return false;
    const now = Date.now();
    const last = this.said.get(key);
    if (last && now - last < again * 1000) return false;
    const msg = { text, key, valid, maxAge, t: now };
    if (urgent) {
      this.next = null;
      this.current = null;
      speechSynthesis.cancel();
      this.speak(msg);
      return true;
    }
    if (this.busy()) {
      if (!this.next || this.next.key !== key) this.next = msg; // newest wins; no pile-up
      return true;
    }
    this.speak(msg);
    return true;
  }

  speak(msg) {
    this.said.set(msg.key, Date.now());
    const u = new SpeechSynthesisUtterance(msg.text);
    u.lang = this.voice ? this.voice.lang : "en-IN";
    if (this.voice) u.voice = this.voice;
    u.rate = this.rate;
    const done = () => {
      if (this.current !== msg) return;
      this.current = null;
      this.playNext();
    };
    u.onend = done;
    u.onerror = done;
    this.current = msg;
    speechSynthesis.speak(u);
    this.log.push(msg.text);
    if (this.log.length > 30) this.log.shift();
  }

  playNext() {
    const m = this.next;
    this.next = null;
    if (!m || !this.on) return;
    const stale = Date.now() - m.t > m.maxAge * 1000 || (m.valid && !m.valid());
    if (stale) { this.dropped.push(m.text); if (this.dropped.length > 30) this.dropped.shift(); return; }
    this.speak(m);
  }
}

// The first sentence of a longer explanation (spoken advice stays short).
export const firstSentence = (s) => String(s || "").split(/(?<=\.)\s/)[0];

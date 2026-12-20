import fs from 'fs';
import path from 'path';
import { load as parseYaml } from 'js-yaml';
import type { CityConfig, CityId } from '../../shared/types.ts';

const CONFIG_DIR = path.resolve(process.cwd(), 'config', 'cities');

const CITY_FILES: Record<CityId, string> = {
  coimbatore: 'coimbatore.yaml',
  generic_indian_city: 'generic_indian_city.yaml',
};

const cachedCities = new Map<CityId, CityConfig>();

export function loadCityConfig(cityId: CityId): CityConfig {
  const existing = cachedCities.get(cityId);
  if (existing) {
    return existing;
  }

  const filePath = path.join(CONFIG_DIR, CITY_FILES[cityId]);
  if (!fs.existsSync(filePath)) {
    throw new Error(`Missing city configuration file: ${filePath}`);
  }

  const raw = fs.readFileSync(filePath, 'utf-8');
  const parsed = parseYaml(raw) as CityConfig;

  if (!parsed || !parsed.id || !Array.isArray(parsed.intersections) || !Array.isArray(parsed.road_segments)) {
    throw new Error(`Invalid city configuration structure in ${filePath}`);
  }

  cachedCities.set(cityId, parsed);
  return parsed;
}

export function listAvailableCities(): Array<{
  id: CityId;
  name: string;
  subtitle: string;
  data_classification: string;
}> {
  return (['coimbatore', 'generic_indian_city'] as CityId[]).map((id) => {
    const cfg = loadCityConfig(id);
    return {
      id: cfg.id,
      name: cfg.name,
      subtitle: cfg.subtitle,
      data_classification: cfg.data_classification,
    };
  });
}

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { config } from '../../config/env.js';

export interface MgCityInfo {
  id: number;
  nome: string;
}

let cachedCities: MgCityInfo[] | null = null;

function normalizeString(str: string): string {
  return (str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export function getAllMgCities(): MgCityInfo[] {
  if (cachedCities && cachedCities.length > 0) {
    return cachedCities;
  }

  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const pathsToTry = [
    path.join(currentDir, 'ibge_mg_municipios.json'),
    path.resolve(process.cwd(), 'src', 'modules', 'tenders', 'ibge_mg_municipios.json'),
    path.join(config.dataDir, 'ibge_mg_municipios.json'),
    path.resolve(process.cwd(), 'data', 'ibge_mg_municipios.json'),
  ];

  for (const p of pathsToTry) {
    try {
      if (fs.existsSync(p)) {
        const parsed = JSON.parse(fs.readFileSync(p, 'utf-8'));
        if (Array.isArray(parsed) && parsed.length > 0) {
          cachedCities = parsed;
          return cachedCities;
        }
      }
    } catch {}
  }

  cachedCities = [];
  return cachedCities;
}

export function resolveMgCity(input: string): MgCityInfo | null {
  if (!input) return null;

  const cleaned = input
    .replace(/^(?:na\s+cidade\s+de|no\s+municipio\s+de|cidade\s+de|municipio\s+de|em|na|no)\s+/i, '')
    .replace(/\s+(?:mg|minas\s+gerais)$/i, '')
    .trim();

  const normInput = normalizeString(cleaned);
  if (!normInput || normInput.length < 3) return null;

  const cities = getAllMgCities();
  if (cities.length === 0) return null;

  // 1. Igualdade exata normalizada
  const exact = cities.find((c) => normalizeString(c.nome) === normInput);
  if (exact) return exact;

  // 2. Input contém o nome completo de um município (nomes mais longos primeiro)
  const sorted = [...cities].sort((a, b) => b.nome.length - a.nome.length);
  const foundInInput = sorted.find((c) => {
    const cNorm = normalizeString(c.nome);
    if (cNorm.length < 5) {
      const regex = new RegExp(`\\b${cNorm}\\b`, 'i');
      return regex.test(normInput);
    }
    return normInput.includes(cNorm);
  });
  if (foundInInput) return foundInInput;

  // 3. Nome da cidade contém o input (quando >= 5 caracteres)
  if (normInput.length >= 5) {
    const cityContainsInput = sorted.find((c) => normalizeString(c.nome).includes(normInput));
    if (cityContainsInput) return cityContainsInput;
  }

  return null;
}

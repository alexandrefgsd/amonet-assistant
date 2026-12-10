import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(rootDir, '.env') });

const BASE_URL = (process.env.AMONET_VPS_URL || 'http://3.91.5.99:3334').replace(/\/$/, '');
const USERNAME = process.env.DASHBOARD_USER || 'alexandre';
const PASSWORD = process.env.DASHBOARD_PASSWORD || 'amonet@2026';

async function deployToVps() {
  console.log(`🚀 Conectando à Amonet na VPS (${BASE_URL}) para acionar auto-atualização...`);

  const loginRes = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: USERNAME, password: PASSWORD }),
  });

  const loginData = await loginRes.json();
  if (!loginData.success || !loginData.token) {
    throw new Error(`Falha no login (${loginRes.status}): ${JSON.stringify(loginData)}`);
  }

  console.log('✅ Autenticado na Amonet com sucesso. Disparando /api/system/update...');

  const updateRes = await fetch(`${BASE_URL}/api/system/update`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${loginData.token}`,
    },
  });

  const updateData = await updateRes.json();
  console.log('📦 Resposta da VPS:', JSON.stringify({
    success: updateData.success,
    message: updateData.message,
    oldCommit: updateData.oldCommit,
    newCommit: updateData.newCommit,
    updated: updateData.updated,
  }, null, 2));

  if (!updateData.success) {
    throw new Error(updateData.message || 'Erro durante auto-atualização na VPS.');
  }

  console.log(`🎉 Amonet na VPS atualizada para o commit ${updateData.newCommit} e reiniciando via PM2!`);
}

deployToVps().catch((err) => {
  console.error('❌ Falha no deploy remoto:', err?.message || err);
  process.exit(1);
});

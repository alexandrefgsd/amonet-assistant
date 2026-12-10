#!/usr/bin/env bash
set -e

echo "=============================================================="
echo "   🔄 ATUALIZANDO AMONET ASSISTANT NA VPS"
echo "=============================================================="
echo ""

cd "$(dirname "$0")"

echo "[1/4] 📥 Puxando últimas alterações do GitHub..."
git pull origin main

echo ""
echo "[2/4] 📦 Instalando/atualizando dependências..."
npm install

echo ""
echo "[3/4] 🔨 Compilando backend TypeScript e frontend Vue 3..."
npm run build

echo ""
echo "[4/4] 🚀 Reiniciando apenas o processo 'amonet' no PM2..."
pm2 restart amonet

echo ""
echo "✅ AMONET ATUALIZADA COM SUCESSO!"
pm2 status amonet
pm2 logs amonet --lines 15 --nostream

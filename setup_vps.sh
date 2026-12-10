#!/usr/bin/env bash
set -e

echo "=============================================================="
echo "   ⚖️  SETUP DA AMONET NA VPS (INSTÂNCIA APARTADA DA CORA)"
echo "=============================================================="
echo ""

cd "$(dirname "$0")"

# 1. Garantir timezone America/Sao_Paulo
echo "[1/6] ⏰ Verificando fuso horário (America/Sao_Paulo)..."
sudo timedatectl set-timezone America/Sao_Paulo 2>/dev/null || true
echo "Horário atual: $(date)"

# 2. Verificar Node.js e PM2 (já presentes na VM da Cora, instala se necessário)
echo ""
echo "[2/6] 🟢 Verificando Node.js e PM2..."
if ! command -v node &> /dev/null; then
    curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
    sudo apt-get install -y nodejs
fi
if ! command -v pm2 &> /dev/null; then
    sudo npm install -g pm2
fi
echo "Node: $(node -v) | PM2: $(pm2 -v)"

# 3. Preparar .env dedicado da Amonet (sem alterar nada na Cora)
echo ""
echo "[3/6] 🔐 Verificando arquivo .env da Amonet..."
if [ ! -f ".env" ]; then
    cp .env.example .env
    # Se a Cora já tiver GEMINI_API_KEY na mesma VM, reaproveita apenas a chave de forma segura
    if [ -f "$HOME/cora-assistant/.env" ]; then
        CORA_KEY=$(grep -E "^GEMINI_API_KEY=" "$HOME/cora-assistant/.env" | head -n1 | cut -d'=' -f2-)
        if [ -n "$CORA_KEY" ] && [ "$CORA_KEY" != "SUA_CHAVE_GEMINI_AQUI" ]; then
            sed -i "s|^GEMINI_API_KEY=.*|GEMINI_API_KEY=${CORA_KEY}|" .env
            echo "✅ .env criado e GEMINI_API_KEY reaproveitada de ~/cora-assistant/.env (somente leitura)."
        else
            echo "⚠️  .env criado a partir de .env.example. Edite .env e informe GEMINI_API_KEY!"
        fi
    else
        echo "⚠️  .env criado a partir de .env.example. Edite .env e informe GEMINI_API_KEY!"
    fi
else
    echo "✅ .env da Amonet já existe."
fi

# 4. Abrir porta 3334 no firewall UFW local (se ativo)
echo ""
echo "[4/6] 🛡️ Verificando porta 3334 (apartada da porta 3333 da Cora)..."
if command -v ufw &> /dev/null && sudo ufw status | grep -q "Status: active"; then
    sudo ufw allow 3334/tcp
    echo "✅ Porta 3334 liberada no UFW."
else
    echo "ℹ️  UFW inativo. Lembre-se de liberar TCP 3334 no Security Group da AWS EC2."
fi

# 5. Instalar dependências e compilar backend + painel Vue 3
echo ""
echo "[5/6] 🔨 Instalando dependências e compilando Amonet..."
npm install
npm run build

# 6. Iniciar processo PM2 dedicado ("amonet"), sem afetar "cora"
echo ""
echo "[6/6] 🚀 Iniciando processo PM2 dedicado 'amonet'..."
pm2 delete amonet 2>/dev/null || true
pm2 start dist/index.js --name "amonet" --time
pm2 save

echo ""
echo "=============================================================="
echo "   🎉 AMONET INICIALIZADA COM SUCESSO NA VPS!"
echo "=============================================================="
echo ""
pm2 status
echo ""
echo "📱 Para parear o WhatsApp da Amonet agora, acesse no navegador:"
echo "   http://3.91.5.99:3334/whatsapp-qr"
echo ""
echo "🌐 Painel Web da Amonet:"
echo "   http://3.91.5.99:3334"
echo ""
echo "📋 Logs ao vivo da Amonet:"
echo "   pm2 logs amonet --lines 40"

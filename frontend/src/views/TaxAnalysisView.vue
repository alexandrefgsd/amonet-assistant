<template>
  <div class="space-y-6 max-w-7xl mx-auto">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 class="text-2xl font-extrabold text-white">⚖️ Análise Tributária de Fornecedor</h2>
        <p class="text-sm text-slate-400">
          Simulador direto no painel e histórico completo das análises do grupo <span class="text-amber-300 font-semibold">Amonet no AnaliseTributoFornecedor</span>
        </p>
      </div>
      <button
        @click="clearGroupMemory"
        class="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-300 border border-slate-700 cursor-pointer"
      >
        🧹 Limpar Memória de Sessão do Grupo
      </button>
    </div>

    <!-- Consulta Rápida Optante Simples Nacional / Regime do Fornecedor (CNPJ) -->
    <div class="glass-panel rounded-2xl p-5 space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 class="font-bold text-white">🔎 Consulta Optante & Regime Tributário do Fornecedor (Base RFB)</h3>
          <p class="text-xs text-slate-400">
            Verifica automaticamente Simples Nacional, MEI, Histórico Lucro Real/Presumido (ECF), UF, CNAE e Inscrição Estadual — a Amonet também faz essa consulta sozinha sempre que detectar um CNPJ nas propostas!
          </p>
        </div>
        <a
          href="https://www8.receita.fazenda.gov.br/simplesnacional/aplicacoes.aspx?id=21"
          target="_blank"
          class="text-xs text-cyan-300 hover:underline shrink-0"
        >
          Portal Consulta Optantes RFB ↗
        </a>
      </div>

      <div class="flex flex-wrap gap-2">
        <input
          v-model="cnpjInput"
          @keyup.enter="lookupSupplier(false)"
          placeholder="Digite o CNPJ do fornecedor (ex: 00.000.000/0001-00)"
          class="flex-1 min-w-[240px] glass-input rounded-xl px-3.5 py-2 text-sm text-white font-mono"
        />
        <button
          @click="lookupSupplier(false)"
          :disabled="lookingUpSupplier"
          class="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs cursor-pointer disabled:opacity-60"
        >
          {{ lookingUpSupplier ? '⏳ Consultando RFB...' : '🔎 Consultar Fornecedor' }}
        </button>
      </div>

      <p v-if="supplierError" class="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-xl px-3 py-2">
        {{ supplierError }}
      </p>

      <div v-if="supplierProfile" class="glass-card rounded-xl p-4 space-y-3 border border-cyan-500/30">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div class="text-sm font-bold text-white">
              {{ supplierProfile.legalName }}
              <span v-if="supplierProfile.tradeName" class="text-slate-400 font-normal">({{ supplierProfile.tradeName }})</span>
            </div>
            <div class="text-xs text-slate-400 mt-0.5 font-mono">
              {{ supplierProfile.cnpjFormatted }} • {{ supplierProfile.municipality }}/{{ supplierProfile.uf }} • Situação: {{ supplierProfile.registrationStatus }}
            </div>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <span
              class="text-[11px] font-bold px-2.5 py-1 rounded-full border"
              :class="
                supplierProfile.simplesOptant
                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                  : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
              "
            >
              {{ supplierProfile.inferredCurrentRegime }}
            </span>
            <button
              @click="insertSupplierIntoPrompt"
              class="text-[11px] px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold cursor-pointer"
            >
              ⚡ Usar na Análise Abaixo
            </button>
          </div>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-3 gap-2 text-xs">
          <div class="bg-slate-900/60 rounded-lg p-2.5">
            <div class="text-slate-400">Simples Nacional</div>
            <div class="font-bold mt-0.5" :class="supplierProfile.simplesOptant ? 'text-amber-300' : 'text-emerald-300'">
              {{ supplierProfile.simplesOptant === true ? `SIM (desde ${supplierProfile.simplesOptionDate || 'N/D'})` : supplierProfile.simplesOptant === false ? 'NÃO OPTANTE' : 'Indeterminado' }}
            </div>
          </div>
          <div class="bg-slate-900/60 rounded-lg p-2.5">
            <div class="text-slate-400">CNAE Principal</div>
            <div class="text-slate-200 mt-0.5 truncate" :title="supplierProfile.mainCnaeDescription">
              {{ supplierProfile.mainCnaeCode }} — {{ supplierProfile.mainCnaeDescription }}
            </div>
          </div>
          <div class="bg-slate-900/60 rounded-lg p-2.5">
            <div class="text-slate-400">Histórico Regime (ECF/RFB)</div>
            <div class="text-slate-200 mt-0.5 truncate">
              {{ supplierProfile.taxRegimeHistory?.length ? supplierProfile.taxRegimeHistory.slice(0, 2).map((h: any) => `${h.year}: ${h.regime}`).join(' | ') : 'Sem ECF público' }}
            </div>
          </div>
        </div>

        <div class="space-y-1.5">
          <div
            v-for="(alert, idx) in supplierProfile.strategicAlertsForBrSuper || []"
            :key="idx"
            class="text-xs bg-slate-900/70 border border-slate-800 rounded-lg p-2.5 text-slate-200"
          >
            {{ alert }}
          </div>
        </div>
      </div>
    </div>

    <!-- Simulador / Laboratório Web -->
    <div class="glass-panel rounded-2xl p-5 space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h3 class="font-bold text-white">🧪 Laboratório de Cotação & Custo Efetivo</h3>
        <select v-model="selectedCompanyId" class="glass-input rounded-xl px-3 py-1.5 text-xs text-slate-200">
          <option v-for="c in companies" :key="c.id" :value="c.id">
            {{ c.legalName }} ({{ c.tradeName }} — {{ c.uf }})
          </option>
        </select>
      </div>

      <textarea
        v-model="prompt"
        rows="4"
        placeholder="Ex: Preciso comprar 50 ONUs Wi-Fi 6 (NCM 8517.62.59) para comodato/ativo. Fornecedor A (SP, Lucro Real) cota R$ 180,00 cada + frete. Fornecedor B (MG, Simples Nacional) cota R$ 172,00 cada. Qual tem o menor custo efetivo após impostos (DIFAL, PIS/COFINS, ICMS/CIAP) para a AS Informática S.A.?"
        class="w-full glass-input rounded-xl p-3.5 text-sm text-white placeholder-slate-500"
      ></textarea>

      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex flex-wrap items-center gap-2">
          <label class="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 border border-slate-700 cursor-pointer">
            📎 Anexar PDF / Imagem / XML / CSV
            <input type="file" multiple class="hidden" @change="handleFileSelect" accept=".pdf,.png,.jpg,.jpeg,.webp,.xml,.csv,.txt" />
          </label>
          <span v-for="(f, idx) in selectedFiles" :key="idx" class="text-xs px-2.5 py-1 rounded-lg bg-amber-500/15 text-amber-300 border border-amber-500/30 flex items-center gap-1.5">
            {{ f.name }}
            <button @click="selectedFiles.splice(idx, 1)" class="text-rose-300 hover:text-rose-200 cursor-pointer">×</button>
          </span>
        </div>

        <button
          @click="runAnalysis"
          :disabled="analyzing"
          class="px-5 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-bold text-xs transition cursor-pointer disabled:opacity-60"
        >
          {{ analyzing ? '⏳ Analisando com Google Search...' : '⚡ Executar Análise Tributária' }}
        </button>
      </div>

      <p v-if="errorMsg" class="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-xl px-3 py-2">
        {{ errorMsg }}
      </p>
    </div>

    <!-- Lista + Visualizador -->
    <div class="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <div class="lg:col-span-4 glass-panel rounded-2xl p-4 space-y-3 max-h-[680px] overflow-y-auto custom-scrollbar">
        <div class="flex items-center justify-between">
          <h3 class="font-bold text-sm text-white">Histórico ({{ analyses.length }})</h3>
          <button @click="loadData" class="text-xs text-amber-400 hover:underline cursor-pointer">Atualizar</button>
        </div>

        <div v-if="analyses.length === 0" class="text-xs text-slate-500 py-8 text-center">
          Nenhuma análise registrada ainda.
        </div>

        <button
          v-for="item in analyses"
          :key="item.id"
          @click="selectedAnalysis = item"
          class="w-full text-left rounded-xl p-3 border transition cursor-pointer"
          :class="
            selectedAnalysis?.id === item.id
              ? 'bg-amber-500/15 border-amber-500/40'
              : 'bg-slate-900/50 border-slate-800 hover:border-slate-700'
          "
        >
          <div class="flex items-center justify-between gap-2 text-[11px] text-slate-400">
            <span>{{ item.channel === 'whatsapp_group' ? '💬 WhatsApp' : '🌐 Painel Web' }}</span>
            <span>{{ new Date(item.timestamp).toLocaleDateString('pt-BR') }}</span>
          </div>
          <div class="text-xs font-semibold text-white mt-1 line-clamp-2">{{ item.requestSummary }}</div>
          <div class="text-[11px] text-slate-400 mt-1 flex items-center justify-between">
            <span class="truncate">{{ item.senderName }}</span>
            <span v-if="item.usedGoogleSearch" class="text-cyan-300">🌐 Web</span>
          </div>
        </button>
      </div>

      <div class="lg:col-span-8 glass-panel rounded-2xl p-5 space-y-4 min-h-[420px]">
        <template v-if="selectedAnalysis">
          <div class="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 pb-3">
            <div>
              <div class="text-xs text-amber-300 font-semibold">
                {{ selectedAnalysis.senderName }} • {{ new Date(selectedAnalysis.timestamp).toLocaleString('pt-BR') }}
              </div>
              <h4 class="text-base font-bold text-white mt-0.5">{{ selectedAnalysis.requestSummary }}</h4>
            </div>
            <div class="flex items-center gap-2 text-[11px]">
              <span class="px-2 py-1 rounded-lg bg-slate-800 text-slate-300 font-mono">{{ selectedAnalysis.modelUsed }}</span>
              <span class="px-2 py-1 rounded-lg bg-slate-800 text-slate-300">{{ (selectedAnalysis.durationMs / 1000).toFixed(1) }}s</span>
            </div>
          </div>

          <div v-if="selectedAnalysis.attachments?.length" class="flex flex-wrap gap-2">
            <span
              v-for="att in selectedAnalysis.attachments"
              :key="att.name"
              class="text-xs px-2.5 py-1 rounded-lg bg-slate-800 text-slate-300 border border-slate-700"
            >
              📎 {{ att.name }} ({{ (att.sizeBytes / 1024).toFixed(1) }} KB)
            </span>
          </div>

          <div v-if="selectedAnalysis.consultedSuppliers?.length" class="flex flex-wrap gap-2">
            <span
              v-for="sup in selectedAnalysis.consultedSuppliers"
              :key="sup.cnpj"
              class="text-xs px-2.5 py-1 rounded-lg bg-cyan-500/10 text-cyan-200 border border-cyan-500/30"
            >
              🔎 {{ sup.legalName }} ({{ sup.cnpjFormatted }} • {{ sup.uf }} • {{ sup.inferredCurrentRegime }})
            </span>
          </div>

          <div class="bg-slate-900/70 border border-slate-800 rounded-xl p-4 text-sm text-slate-200 whitespace-pre-wrap leading-relaxed max-h-[520px] overflow-y-auto custom-scrollbar">
            {{ selectedAnalysis.responseText }}
          </div>

          <div v-if="selectedAnalysis.sources?.length" class="space-y-1.5">
            <div class="text-xs font-bold text-cyan-300">📚 Fontes consultadas via Google Search Grounding:</div>
            <div class="flex flex-wrap gap-2">
              <a
                v-for="src in selectedAnalysis.sources"
                :key="src.url"
                :href="src.url"
                target="_blank"
                class="text-xs px-2.5 py-1 rounded-lg bg-cyan-500/10 text-cyan-300 border border-cyan-500/30 hover:bg-cyan-500/20 truncate max-w-xs"
              >
                {{ src.title }} ↗
              </a>
            </div>
          </div>
        </template>
        <div v-else class="h-full flex items-center justify-center text-sm text-slate-500 py-16">
          Selecione uma análise ao lado ou execute uma simulação acima para visualizar o parecer completo.
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { apiFetch } from '../services/api';

const companies = ref<any[]>([]);
const selectedCompanyId = ref('');
const analyses = ref<any[]>([]);
const selectedAnalysis = ref<any>(null);
const prompt = ref('');
const selectedFiles = ref<Array<{ name: string; mimeType: string; base64: string }>>([]);
const analyzing = ref(false);
const errorMsg = ref('');
const cnpjInput = ref('');
const lookingUpSupplier = ref(false);
const supplierError = ref('');
const supplierProfile = ref<any>(null);

async function lookupSupplier(forceRefresh = false) {
  const digits = cnpjInput.value.replace(/\D/g, '');
  if (digits.length !== 14) {
    supplierError.value = 'Informe um CNPJ válido com 14 dígitos.';
    return;
  }
  lookingUpSupplier.value = true;
  supplierError.value = '';
  try {
    const res = await apiFetch(`/api/tax/supplier/${digits}${forceRefresh ? '?refresh=true' : ''}`);
    supplierProfile.value = res.supplier;
  } catch (err: any) {
    supplierError.value = err?.message || 'Não foi possível consultar este CNPJ.';
  } finally {
    lookingUpSupplier.value = false;
  }
}

function insertSupplierIntoPrompt() {
  if (!supplierProfile.value) return;
  const s = supplierProfile.value;
  const snippet = `Avaliar compra com o fornecedor ${s.legalName} (CNPJ ${s.cnpjFormatted}, UF ${s.uf}, Regime identificado: ${s.inferredCurrentRegime}). Vale manter e negociar adequação ou trocar de fornecedor? Dados da cotação: `;
  prompt.value = prompt.value ? `${prompt.value}\n\n${snippet}` : snippet;
}

async function loadData() {
  const [compRes, anaRes] = await Promise.all([
    apiFetch('/api/companies'),
    apiFetch('/api/tax/analyses?limit=60'),
  ]);
  companies.value = compRes.companies || [];
  if (!selectedCompanyId.value && companies.value.length > 0) {
    selectedCompanyId.value = (companies.value.find((c) => c.isDefault) || companies.value[0]).id;
  }
  analyses.value = anaRes.analyses || [];
  if (!selectedAnalysis.value && analyses.value.length > 0) {
    selectedAnalysis.value = analyses.value[0];
  }
}

function handleFileSelect(e: Event) {
  const input = e.target as HTMLInputElement;
  const files = Array.from(input.files || []);
  for (const file of files) {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      selectedFiles.value.push({
        name: file.name,
        mimeType: file.type || 'application/octet-stream',
        base64,
      });
    };
    reader.readAsDataURL(file);
  }
  input.value = '';
}

async function runAnalysis() {
  analyzing.value = true;
  errorMsg.value = '';
  try {
    const res = await apiFetch('/api/tax/analyze', {
      method: 'POST',
      body: JSON.stringify({
        prompt: prompt.value,
        companyId: selectedCompanyId.value,
        files: selectedFiles.value,
      }),
    });
    prompt.value = '';
    selectedFiles.value = [];
    await loadData();
    if (res.analysis) selectedAnalysis.value = res.analysis;
  } catch (err: any) {
    errorMsg.value = err?.message || 'Erro ao executar análise tributária.';
  } finally {
    analyzing.value = false;
  }
}

async function clearGroupMemory() {
  if (!confirm('Limpar o histórico recente da sessão de comparações no grupo WhatsApp?')) return;
  await apiFetch('/api/tax/memory/clear', { method: 'POST' });
  alert('Memória de sessão limpa com sucesso!');
}

onMounted(loadData);
</script>

<template>
  <div class="space-y-6 max-w-7xl mx-auto">
    <div class="flex flex-wrap items-center justify-between gap-4">
      <div>
        <h2 class="text-2xl font-extrabold text-white">🤝 Base de Fornecedores Cadastrados</h2>
        <p class="text-sm text-slate-400">
          Todo novo CNPJ consultado no grupo ou no painel entra automaticamente aqui para <span class="text-emerald-300 font-semibold">benchmarking de efetividade tributária</span> da BrSuper
        </p>
      </div>
      <div class="flex items-center gap-2">
        <button @click="loadSuppliers" class="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 border border-slate-700 cursor-pointer">
          🔄 Atualizar
        </button>
      </div>
    </div>

    <!-- Cadastro Rápido por CNPJ -->
    <div class="glass-panel rounded-2xl p-5 space-y-3">
      <h3 class="font-bold text-white text-sm">➕ Cadastrar / Consultar Novo Fornecedor por CNPJ (Base Oficial RFB)</h3>
      <div class="flex flex-wrap gap-2">
        <input
          v-model="newCnpj"
          @keyup.enter="registerByCnpj"
          placeholder="Digite o CNPJ (ex: 00.000.000/0001-00)"
          class="flex-1 min-w-[240px] glass-input rounded-xl px-3.5 py-2 text-sm text-white font-mono"
        />
        <button
          @click="registerByCnpj"
          :disabled="registering"
          class="px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs cursor-pointer disabled:opacity-60"
        >
          {{ registering ? '⏳ Consultando RFB...' : '🔎 Consultar & Cadastrar' }}
        </button>
      </div>
      <p v-if="bannerMsg" class="text-xs text-emerald-300">{{ bannerMsg }}</p>
      <p v-if="errorMsg" class="text-xs text-rose-400">{{ errorMsg }}</p>
    </div>

    <!-- KPIs -->
    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      <div class="glass-card rounded-2xl p-4">
        <div class="text-xs text-slate-400">Fornecedores Cadastrados</div>
        <div class="text-2xl font-extrabold text-white mt-1">{{ suppliers.length }}</div>
        <div class="text-[11px] text-slate-500 mt-1">Base ativa para alertas cruzados</div>
      </div>
      <div class="glass-card rounded-2xl p-4 border border-emerald-500/30">
        <div class="text-xs text-emerald-200">Eficiência Tributária Alta</div>
        <div class="text-2xl font-extrabold text-emerald-400 mt-1">{{ countByEff('alta') }}</div>
        <div class="text-[11px] text-slate-400 mt-1">MG + Lucro Real / Presumido</div>
      </div>
      <div class="glass-card rounded-2xl p-4 border border-amber-500/30">
        <div class="text-xs text-amber-200">Eficiência Média</div>
        <div class="text-2xl font-extrabold text-amber-300 mt-1">{{ countByEff('media') }}</div>
        <div class="text-[11px] text-slate-400 mt-1">Interestadual Normal ou MG Simples</div>
      </div>
      <div class="glass-card rounded-2xl p-4 border border-rose-500/30">
        <div class="text-xs text-rose-200">Baixa Eficiência / Risco</div>
        <div class="text-2xl font-extrabold text-rose-400 mt-1">{{ countByEff('baixa') + countByEff('risco') }}</div>
        <div class="text-[11px] text-slate-400 mt-1">Simples fora MG / MEI / Irregular</div>
      </div>
    </div>

    <!-- Lista + Detalhe do Fornecedor -->
    <div class="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <div class="lg:col-span-5 glass-panel rounded-2xl p-4 space-y-3 max-h-[720px] flex flex-col">
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <input
            v-model="search"
            placeholder="Buscar nome, CNPJ, UF, item..."
            class="sm:col-span-2 glass-input rounded-xl px-3 py-1.5 text-xs text-white"
          />
          <select v-model="effFilter" class="glass-input rounded-lg px-2 py-1.5 text-[11px] text-white">
            <option value="all">Todas eficiências</option>
            <option value="alta">🟢 Alta Eficiência</option>
            <option value="media">🟡 Média Eficiência</option>
            <option value="baixa">🟠 Baixa Eficiência</option>
            <option value="risco">🔴 Risco Cadastral</option>
          </select>
          <select v-model="regimeFilter" class="glass-input rounded-lg px-2 py-1.5 text-[11px] text-white">
            <option value="all">Todos regimes</option>
            <option value="lucro real">Lucro Real</option>
            <option value="lucro presumido">Lucro Presumido</option>
            <option value="simples">Simples Nacional</option>
            <option value="mei">MEI</option>
          </select>
        </div>

        <div class="flex-1 overflow-y-auto custom-scrollbar space-y-2 pr-1">
          <div v-if="filteredSuppliers.length === 0" class="text-xs text-slate-500 py-10 text-center">
            Nenhum fornecedor cadastrado ainda. Envie um CNPJ no grupo ou cadastre acima!
          </div>

          <button
            v-for="s in filteredSuppliers"
            :key="s.cnpj"
            @click="selectSupplier(s)"
            class="w-full text-left rounded-xl p-3 border transition cursor-pointer space-y-1.5"
            :class="
              selected?.cnpj === s.cnpj
                ? 'bg-amber-500/15 border-amber-500/40'
                : 'bg-slate-900/50 border-slate-800 hover:border-slate-700'
            "
          >
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-bold text-white truncate">{{ s.legalName }}</span>
              <div class="flex items-center gap-1 shrink-0">
                <span
                  v-if="s.regularityLevel"
                  class="text-[10px] font-bold px-1.5 py-0.5 rounded-full border"
                  :class="regBadge(s.regularityLevel)"
                >
                  {{ s.regularityLevel === 'REGULAR' ? '🛡️ OK' : s.regularityLevel === 'ATENCAO' ? '⚠️ ATENÇÃO' : '🚨 IRREG' }}
                </span>
                <span class="text-[10px] font-bold px-2 py-0.5 rounded-full border uppercase" :class="effBadge(s.efficiencyRating)">
                  {{ s.efficiencyRating }}
                </span>
              </div>
            </div>
            <div class="text-[11px] text-slate-400 font-mono">
              {{ s.cnpjFormatted }} • {{ s.municipality }}/{{ s.uf }}
            </div>
            <div class="flex items-center justify-between text-[11px]">
              <span class="text-cyan-300 truncate">{{ s.inferredCurrentRegime }}</span>
              <span v-if="s.annualSpend2026Brl" class="text-emerald-300 font-mono shrink-0">
                2026: R$ {{ Number(s.annualSpend2026Brl).toLocaleString('pt-BR', { maximumFractionDigits: 0 }) }}
              </span>
              <span v-else class="text-slate-500 shrink-0">{{ s.quotes?.length || 0 }} cotação(ões)</span>
            </div>
          </button>
        </div>
      </div>

      <!-- Detalhes e Cotações do Fornecedor Selecionado -->
      <div class="lg:col-span-7 glass-panel rounded-2xl p-5 space-y-4 min-h-[460px]">
        <template v-if="selected">
          <div class="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 pb-3">
            <div>
              <h3 class="text-lg font-extrabold text-white">{{ selected.legalName }}</h3>
              <p class="text-xs text-slate-400 font-mono mt-0.5">
                {{ selected.cnpjFormatted }} • {{ selected.municipality }}/{{ selected.uf }} • Situação: {{ selected.registrationStatus }}
              </p>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <span
                v-if="selected.regularityLevel"
                class="text-xs font-bold px-2.5 py-1 rounded-full border"
                :class="regBadge(selected.regularityLevel)"
              >
                🛡️ {{ selected.regularityLevel }} ({{ selected.regularityScore ?? '—' }}/100)
              </span>
              <span class="text-xs font-bold px-2.5 py-1 rounded-full border uppercase" :class="effBadge(selected.efficiencyRating)">
                Eficiência {{ selected.efficiencyRating }}
              </span>
              <button
                @click="refreshCheckup"
                :disabled="refreshingCheckup"
                class="text-xs px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 cursor-pointer font-semibold disabled:opacity-60"
                title="Reexecutar consulta RFB ao vivo e atualizar Comprovante no Google Drive"
              >
                {{ refreshingCheckup ? '⏳ Consultando...' : '🔄 Check-up RFB' }}
              </button>
              <button
                @click="openCnpjCard(selected.cnpj)"
                class="text-xs px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 cursor-pointer font-semibold"
                title="Abrir Comprovante de Inscrição e Regularidade Cadastral (Espelho Cartão CNPJ imprimível)"
              >
                📄 Cartão CNPJ
              </button>
              <a
                v-if="selected.cnpjCardDriveUrl"
                :href="selected.cnpjCardDriveUrl"
                target="_blank"
                class="text-xs px-2.5 py-1 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/35 font-semibold"
                title="Abrir Comprovante CNPJ arquivado no Google Drive"
              >
                ☁️ Drive ↗
              </a>
              <button
                @click="moveToIntercompany"
                class="text-xs px-2.5 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/30 cursor-pointer"
                title="Remover da lista de fornecedores externos e mover para o contexto de Intercompany / Incorporações"
              >
                🏛️ Mover p/ Grupo
              </button>
              <button @click="deleteCurrent" class="text-xs px-2.5 py-1 rounded-lg bg-rose-500/15 text-rose-300 border border-rose-500/30 cursor-pointer">
                Remover
              </button>
            </div>
          </div>

          <div class="bg-slate-900/70 border border-slate-800 rounded-xl p-3 text-xs text-slate-200">
            <strong class="text-amber-300">Avaliação para AS Informática S.A.:</strong> {{ selected.efficiencyReason }}
          </div>

          <!-- Ficha de Check-up Cadastral (Analista Amonet) -->
          <div class="glass-card rounded-xl p-3.5 space-y-2.5 border border-emerald-500/20">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="text-xs font-bold text-white">🛡️ Check-up Cadastral & Compliance RFB (Analista Amonet)</div>
              <span v-if="selected.checkupPerformedAt" class="text-[10px] text-slate-400">
                Verificado em {{ new Date(selected.checkupPerformedAt).toLocaleString('pt-BR') }}
              </span>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
              <div class="bg-slate-900/65 rounded-lg p-2">
                <div class="text-[10px] text-slate-400">Abertura / Porte</div>
                <div class="font-semibold text-slate-200 mt-0.5">{{ selected.openingDate || 'N/D' }} • {{ selected.companySize || 'N/D' }}</div>
              </div>
              <div class="bg-slate-900/65 rounded-lg p-2">
                <div class="text-[10px] text-slate-400">Capital Social</div>
                <div class="font-semibold text-slate-200 mt-0.5">
                  {{ selected.shareCapital ? `R$ ${Number(selected.shareCapital).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}` : 'N/D' }}
                </div>
              </div>
              <div class="bg-slate-900/65 rounded-lg p-2">
                <div class="text-[10px] text-slate-400">Quadro Societário (QSA)</div>
                <div class="font-semibold text-slate-200 mt-0.5 truncate" :title="(selected.partnersQsa || []).map((p: any) => p.name).join(', ')">
                  {{ selected.partnersQsa?.length ? selected.partnersQsa.slice(0, 2).map((p: any) => p.name).join(', ') : 'Clique em Check-up RFB' }}
                </div>
              </div>
            </div>

            <div v-if="selected.regularityChecks?.length" class="space-y-1">
              <div
                v-for="(chk, idx) in selected.regularityChecks"
                :key="idx"
                class="text-[11px] bg-slate-900/70 border border-slate-800 rounded-lg px-2.5 py-1.5 text-slate-200"
              >
                <span>{{ chk.status === 'ok' ? '✅' : chk.status === 'atencao' ? '⚠️' : '🚨' }}</span>
                <strong class="ml-1 text-white">{{ chk.label }}:</strong> {{ chk.detail }}
              </div>
            </div>
            <div v-else class="text-[11px] text-slate-400">
              Este fornecedor foi cadastrado antes da rotina de Check-up automático — clique em <strong>🔄 Check-up RFB</strong> acima para rodar a auditoria cadastral agora e arquivar o Comprovante no Google Drive.
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div class="glass-card rounded-xl p-3">
              <div class="text-slate-400">Regime Identificado</div>
              <div class="font-bold text-white mt-0.5">{{ selected.inferredCurrentRegime }}</div>
            </div>
            <div class="glass-card rounded-xl p-3">
              <div class="text-slate-400">CNAE Principal</div>
              <div class="text-slate-200 mt-0.5">{{ selected.mainCnaeCode }} — {{ selected.mainCnaeDescription }}</div>
            </div>
          </div>

          <!-- Contexto de Fornecimento (Explicar à Amonet) -->
          <div class="glass-card rounded-xl p-3.5 space-y-2.5 border border-violet-500/30">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="text-xs font-bold text-violet-200">🧠 Contexto de Fornecimento (O que este fornecedor vende/presta à BrSuper)</div>
              <span v-if="selected.supplyContext?.updatedAt" class="text-[10px] text-slate-400">
                Atualizado em {{ new Date(selected.supplyContext.updatedAt).toLocaleDateString('pt-BR') }}
              </span>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-12 gap-2 text-xs">
              <select v-model="supplyNatureInput" class="sm:col-span-5 glass-input rounded-lg px-2.5 py-1.5 text-white">
                <option value="produto_insumo_rede">📦 Produto / Insumo de Rede Telecom</option>
                <option value="ativo_imobilizado">🖥️ Ativo Imobilizado / Equipamentos</option>
                <option value="servico_tecnico_rede">🛠️ Serviço Técnico / Rede / TI</option>
                <option value="servico_consultoria_adm">💼 Consultoria / Jurídico / Contábil / M&A</option>
                <option value="software_saas_licenca">☁️ Software / SaaS / Link IP / SVA</option>
                <option value="locacao_imovel_torre">🏢 Locação Imóvel / Torre / Frota</option>
                <option value="uso_consumo_adm">🧾 Uso e Consumo / Administrativo</option>
                <option value="outros">🔖 Outros</option>
              </select>
              <input
                v-model="supplyDescInput"
                placeholder="Explique o produto ou serviço que a BrSuper compra deste fornecedor..."
                class="sm:col-span-5 glass-input rounded-lg px-2.5 py-1.5 text-white"
              />
              <button
                @click="explainSelectedSupplier"
                :disabled="explainingSupplier || !supplyDescInput.trim()"
                class="sm:col-span-2 rounded-lg bg-violet-500 hover:bg-violet-400 text-slate-950 font-bold py-1.5 cursor-pointer disabled:opacity-60"
              >
                {{ explainingSupplier ? '⏳...' : '🧠 Explicar' }}
              </button>
            </div>

            <div v-if="selected.supplyContext?.aiTaxAnalysis" class="bg-slate-900/75 border border-slate-800 rounded-lg p-2.5 space-y-1 text-[11px] text-slate-200">
              <div class="text-emerald-300 font-semibold">{{ selected.supplyContext.aiTaxAnalysis.summary }}</div>
              <div><strong>2026:</strong> {{ selected.supplyContext.aiTaxAnalysis.taxRegimeImpact2026 }}</div>
              <div><strong>2027 (CBS/IBS):</strong> {{ selected.supplyContext.aiTaxAnalysis.taxReformImpact2027 }}</div>
              <div class="text-amber-200"><strong>Ação:</strong> {{ selected.supplyContext.aiTaxAnalysis.recommendedAction }}</div>
            </div>
          </div>

          <!-- Histórico de Cotações / Preços de Referência -->
          <div class="space-y-2.5">
            <div class="flex items-center justify-between">
              <h4 class="font-bold text-sm text-white">🧾 Histórico de Cotações / Preços ({{ selected.quotes?.length || 0 }})</h4>
              <button @click="showQuoteForm = !showQuoteForm" class="text-xs text-amber-400 hover:underline cursor-pointer">
                {{ showQuoteForm ? 'Fechar formulário' : '+ Registrar Preço de Referência' }}
              </button>
            </div>

            <div v-if="showQuoteForm" class="glass-card rounded-xl p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
              <input v-model="quoteForm.itemDescription" placeholder="Produto / Serviço (ex: ONU Wi-Fi 6)" class="sm:col-span-2 glass-input rounded-lg px-2.5 py-1.5 text-white" />
              <input v-model="quoteForm.unitLabel" placeholder="Unidade (un, m, mês)" class="glass-input rounded-lg px-2.5 py-1.5 text-white" />
              <input v-model.number="quoteForm.grossUnitPriceBrl" type="number" step="0.01" placeholder="Preço Bruto Unit. R$" class="glass-input rounded-lg px-2.5 py-1.5 text-white" />
              <input v-model.number="quoteForm.effectiveUnitCostBrl" type="number" step="0.01" placeholder="Custo Efetivo Líq. R$" class="glass-input rounded-lg px-2.5 py-1.5 text-white" />
              <button @click="saveQuote" class="rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold py-1.5 cursor-pointer">
                Salvar Preço
              </button>
            </div>

            <div v-if="!selected.quotes?.length" class="text-xs text-slate-500 py-4 text-center bg-slate-900/40 rounded-xl">
              Nenhuma cotação de preço registrada ainda — será preenchida automaticamente na próxima análise deste fornecedor.
            </div>
            <div v-else class="space-y-2 max-h-56 overflow-y-auto custom-scrollbar">
              <div v-for="q in selected.quotes" :key="q.id" class="glass-card rounded-xl p-3 text-xs flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div class="font-bold text-white">{{ q.itemDescription }}</div>
                  <div class="text-[11px] text-slate-400 mt-0.5">
                    {{ new Date(q.quotedAt).toLocaleDateString('pt-BR') }} • {{ q.senderName }}
                    <span v-if="q.ncm"> • NCM {{ q.ncm }}</span>
                  </div>
                </div>
                <div class="text-right font-mono">
                  <div v-if="q.grossUnitPriceBrl" class="text-slate-300">
                    Bruto: R$ {{ Number(q.grossUnitPriceBrl).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) }}/{{ q.unitLabel || 'un' }}
                  </div>
                  <div v-else-if="q.grossTotalPriceBrl" class="text-slate-300">
                    Bruto: R$ {{ Number(q.grossTotalPriceBrl).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) }}
                  </div>
                  <div v-if="q.effectiveUnitCostBrl" class="text-emerald-300 font-bold">
                    Líquido: R$ {{ Number(q.effectiveUnitCostBrl).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) }}/{{ q.unitLabel || 'un' }}
                  </div>
                  <div v-else-if="q.effectiveTotalCostBrl" class="text-emerald-300 font-bold">
                    Líquido: R$ {{ Number(q.effectiveTotalCostBrl).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) }}
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- Observações da Equipe -->
          <div class="space-y-2 pt-2 border-t border-slate-800">
            <label class="block text-xs font-bold text-slate-300">📝 Observações Internas (Condições Comerciais / Prazo / Contato)</label>
            <textarea v-model="notesInput" rows="2" class="w-full glass-input rounded-xl p-2.5 text-xs text-white"></textarea>
            <div class="flex justify-end">
              <button @click="saveNotes" class="px-4 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-white border border-slate-700 cursor-pointer">
                💾 Salvar Observações
              </button>
            </div>
          </div>
        </template>
        <div v-else class="h-full flex items-center justify-center text-sm text-slate-500 py-16">
          Selecione um fornecedor ao lado para ver a ficha fiscal, eficiência tributária e histórico de cotações.
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { apiFetch, getStoredToken } from '../services/api';

const suppliers = ref<any[]>([]);
const selected = ref<any>(null);
const newCnpj = ref('');
const registering = ref(false);
const refreshingCheckup = ref(false);
const bannerMsg = ref('');
const errorMsg = ref('');

const search = ref('');
const effFilter = ref('all');
const regimeFilter = ref('all');
const notesInput = ref('');
const supplyNatureInput = ref('servico_consultoria_adm');
const supplyDescInput = ref('');
const explainingSupplier = ref(false);
const showQuoteForm = ref(false);
const quoteForm = ref({
  itemDescription: '',
  unitLabel: 'un',
  grossUnitPriceBrl: null as number | null,
  effectiveUnitCostBrl: null as number | null,
});

function countByEff(eff: string) {
  return suppliers.value.filter((s) => s.efficiencyRating === eff).length;
}

function effBadge(eff: string) {
  if (eff === 'alta') return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40';
  if (eff === 'media') return 'bg-amber-500/15 text-amber-300 border-amber-500/40';
  if (eff === 'baixa') return 'bg-orange-500/15 text-orange-300 border-orange-500/40';
  return 'bg-rose-500/15 text-rose-300 border-rose-500/40';
}

function regBadge(level?: string) {
  if (level === 'REGULAR') return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40';
  if (level === 'ATENCAO') return 'bg-amber-500/15 text-amber-300 border-amber-500/40';
  return 'bg-rose-500/15 text-rose-300 border-rose-500/40';
}

const filteredSuppliers = computed(() =>
  suppliers.value.filter((s) => {
    if (effFilter.value !== 'all' && s.efficiencyRating !== effFilter.value) return false;
    if (regimeFilter.value !== 'all' && !(s.inferredCurrentRegime || '').toLowerCase().includes(regimeFilter.value)) return false;
    if (search.value.trim()) {
      const q = search.value.toLowerCase();
      const hay = `${s.legalName} ${s.tradeName} ${s.cnpj} ${s.uf} ${s.mainCnaeDescription} ${(s.quotes || []).map((x: any) => x.itemDescription).join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  })
);

function selectSupplier(s: any) {
  selected.value = s;
  notesInput.value = s?.notes || '';
  supplyNatureInput.value = s?.supplyContext?.supplyNature || 'servico_consultoria_adm';
  supplyDescInput.value = s?.supplyContext?.description || '';
  showQuoteForm.value = false;
}

async function explainSelectedSupplier() {
  if (!selected.value || !supplyDescInput.value.trim()) return;
  explainingSupplier.value = true;
  bannerMsg.value = '';
  errorMsg.value = '';
  try {
    await apiFetch('/api/sentinel/explain-supplier', {
      method: 'POST',
      body: JSON.stringify({
        cnpj: selected.value.cnpj,
        supplyNature: supplyNatureInput.value,
        description: supplyDescInput.value.trim(),
      }),
    });
    bannerMsg.value = `🧠 Contexto de fornecimento salvo e reanalisado pela Amonet para ${selected.value.legalName}!`;
    await loadSuppliers();
  } catch (err: any) {
    errorMsg.value = err?.message || 'Erro ao salvar contexto de fornecimento.';
  } finally {
    explainingSupplier.value = false;
  }
}

async function loadSuppliers() {
  const res = await apiFetch('/api/tax/suppliers');
  suppliers.value = res.suppliers || [];
  if (selected.value) {
    const updated = suppliers.value.find((s) => s.cnpj === selected.value.cnpj);
    if (updated) selectSupplier(updated);
    else selected.value = suppliers.value[0] || null;
  } else if (suppliers.value.length > 0) {
    selectSupplier(suppliers.value[0]);
  }
}

async function registerByCnpj() {
  const digits = newCnpj.value.replace(/\D/g, '');
  if (digits.length !== 14) {
    errorMsg.value = 'Informe um CNPJ válido com 14 dígitos.';
    return;
  }
  registering.value = true;
  bannerMsg.value = '';
  errorMsg.value = '';
  try {
    const res = await apiFetch(`/api/tax/supplier/${digits}?refresh=true`);
    newCnpj.value = '';
    if (res.skippedAsGroupEntity) {
      bannerMsg.value = `🏛️ ${res.supplier.legalName} pertence ao Grupo BrSuper / Intercompany (mantida fora da base de fornecedores externos — veja na aba Empresas & Regras).`;
    } else {
      bannerMsg.value = res.isNew
        ? `✅ Novo fornecedor externo cadastrado: ${res.registered.legalName} (Eficiência ${res.registered.efficiencyRating.toUpperCase()})!`
        : `✅ Fornecedor atualizado: ${res.registered.legalName}.`;
    }
    await loadSuppliers();
    if (res.registered) selectSupplier(res.registered);
  } catch (err: any) {
    errorMsg.value = err?.message || 'Erro ao consultar CNPJ.';
  } finally {
    registering.value = false;
  }
}

async function saveNotes() {
  if (!selected.value) return;
  await apiFetch(`/api/tax/suppliers/${selected.value.cnpj}`, {
    method: 'PATCH',
    body: JSON.stringify({ notes: notesInput.value }),
  });
  bannerMsg.value = '✅ Observações salvas!';
  await loadSuppliers();
}

async function saveQuote() {
  if (!selected.value || !quoteForm.value.itemDescription.trim()) return;
  await apiFetch(`/api/tax/suppliers/${selected.value.cnpj}/quotes`, {
    method: 'POST',
    body: JSON.stringify(quoteForm.value),
  });
  quoteForm.value = { itemDescription: '', unitLabel: 'un', grossUnitPriceBrl: null, effectiveUnitCostBrl: null };
  showQuoteForm.value = false;
  bannerMsg.value = '✅ Preço de referência salvo no histórico do fornecedor!';
  await loadSuppliers();
}

function openCnpjCard(cnpj: string) {
  const token = getStoredToken();
  window.open(`/api/tax/cnpj-card/${cnpj}?token=${encodeURIComponent(token)}`, '_blank');
}

async function refreshCheckup() {
  if (!selected.value) return;
  refreshingCheckup.value = true;
  bannerMsg.value = '';
  errorMsg.value = '';
  try {
    const res = await apiFetch(`/api/tax/supplier/${selected.value.cnpj}?refresh=true`);
    bannerMsg.value = res.cnpjCardDriveUrl
      ? `🛡️ Check-up RFB atualizado (${res.supplier.regularityLevel} ${res.supplier.regularityScore}/100) e Comprovante CNPJ arquivado no Google Drive!`
      : `🛡️ Check-up RFB atualizado (${res.supplier.regularityLevel} ${res.supplier.regularityScore}/100)!`;
    await loadSuppliers();
    if (res.registered) selectSupplier(res.registered);
  } catch (err: any) {
    errorMsg.value = err?.message || 'Erro ao executar check-up RFB.';
  } finally {
    refreshingCheckup.value = false;
  }
}

async function moveToIntercompany() {
  if (!selected.value) return;
  if (!confirm(`Mover ${selected.value.legalName} para o contexto de Intercompany / Incorporações do Grupo BrSuper (removendo de Fornecedores Externos)?`)) return;
  await apiFetch(`/api/intercompany/reclassify-supplier/${selected.value.cnpj}`, { method: 'POST' });
  bannerMsg.value = `🏛️ ${selected.value.legalName} movida para Intercompany / Incorporações (aba Empresas & Regras).`;
  selected.value = null;
  await loadSuppliers();
}

async function deleteCurrent() {
  if (!selected.value) return;
  if (!confirm(`Remover ${selected.value.legalName} da Base de Fornecedores?`)) return;
  await apiFetch(`/api/tax/suppliers/${selected.value.cnpj}`, { method: 'DELETE' });
  selected.value = null;
  await loadSuppliers();
}

onMounted(loadSuppliers);
</script>

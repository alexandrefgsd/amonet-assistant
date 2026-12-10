<template>
  <div class="space-y-6 max-w-7xl mx-auto">
    <div>
      <h2 class="text-2xl font-extrabold text-white">🏢 Empresas do Grupo BrSuper & Regras Internas</h2>
      <p class="text-sm text-slate-400">
        Calibre o perfil tributário da AS Informática S.A. (e futuras empresas do grupo) e cadastre diretrizes da contabilidade
      </p>
    </div>

    <!-- Perfis Empresariais -->
    <div class="glass-panel rounded-2xl p-5 space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 class="font-bold text-white">Perfis Fiscais Cadastrados</h3>
        <button
          @click="startNewCompany"
          class="px-3.5 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 text-xs font-bold cursor-pointer"
        >
          + Nova Empresa do Grupo
        </button>
      </div>

      <div class="flex flex-wrap gap-2">
        <button
          v-for="c in companies"
          :key="c.id"
          @click="selectCompany(c)"
          class="px-3.5 py-2 rounded-xl text-xs font-bold border transition cursor-pointer"
          :class="
            form.id === c.id
              ? 'bg-amber-500 text-slate-950 border-amber-400'
              : 'bg-slate-900/70 text-slate-300 border-slate-700 hover:border-slate-500'
          "
        >
          {{ c.tradeName }} ({{ c.uf }}) {{ c.isDefault ? '★' : '' }}
        </button>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs pt-2">
        <div>
          <label class="block text-slate-400 mb-1">Razão Social</label>
          <input v-model="form.legalName" class="w-full glass-input rounded-xl px-3 py-2 text-white" />
        </div>
        <div>
          <label class="block text-slate-400 mb-1">Nome Fantasia</label>
          <input v-model="form.tradeName" class="w-full glass-input rounded-xl px-3 py-2 text-white" />
        </div>
        <div>
          <label class="block text-slate-400 mb-1">CNPJ</label>
          <input v-model="form.cnpj" placeholder="00.000.000/0001-00" class="w-full glass-input rounded-xl px-3 py-2 text-white" />
        </div>
        <div>
          <label class="block text-slate-400 mb-1">Regime Tributário</label>
          <select v-model="form.taxRegime" class="w-full glass-input rounded-xl px-3 py-2 text-white">
            <option value="lucro_real">Lucro Real (Não-Cumulativo)</option>
            <option value="lucro_presumido">Lucro Presumido</option>
            <option value="simples_nacional">Simples Nacional</option>
          </select>
        </div>
        <div>
          <label class="block text-slate-400 mb-1">UF Sede</label>
          <input v-model="form.uf" maxlength="2" class="w-full glass-input rounded-xl px-3 py-2 text-white uppercase" />
        </div>
        <div>
          <label class="block text-slate-400 mb-1">ICMS Interno UF (%)</label>
          <input v-model.number="form.icmsInternalRate" type="number" step="0.5" class="w-full glass-input rounded-xl px-3 py-2 text-white" />
        </div>
        <div class="md:col-span-3">
          <label class="block text-slate-400 mb-1">Atividades Principais</label>
          <textarea v-model="form.primaryActivities" rows="2" class="w-full glass-input rounded-xl px-3 py-2 text-white"></textarea>
        </div>
        <div class="md:col-span-3">
          <label class="block text-slate-400 mb-1">Diretrizes de Créditos, DIFAL, CIAP e Retenções</label>
          <textarea v-model="form.creditRulesSummary" rows="5" class="w-full glass-input rounded-xl px-3 py-2 text-white font-mono text-[11px]"></textarea>
        </div>
        <div class="md:col-span-3">
          <label class="block text-slate-400 mb-1">Notas de Reforma Tributária (CBS/IBS 2026–2033)</label>
          <textarea v-model="form.reformNotes" rows="4" class="w-full glass-input rounded-xl px-3 py-2 text-white font-mono text-[11px]"></textarea>
        </div>
      </div>

      <div class="flex items-center justify-between pt-2">
        <label class="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
          <input type="checkbox" v-model="form.isDefault" class="accent-amber-500" />
          Empresa padrão nas análises do grupo WhatsApp
        </label>
        <div class="flex items-center gap-2">
          <span v-if="saveMsg" class="text-xs text-emerald-400">{{ saveMsg }}</span>
          <button
            @click="saveCompany"
            class="px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs cursor-pointer"
          >
            💾 Salvar Perfil Fiscal
          </button>
        </div>
      </div>
    </div>

    <!-- Estrutura Societária: Intercompany & Empresas Incorporadas (Separado de Fornecedores) -->
    <div class="glass-panel rounded-2xl p-5 space-y-4 border border-cyan-500/25">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 class="font-bold text-white">🏛️ Intercompany & Empresas Incorporadas (Grupo BrSuper)</h3>
          <p class="text-xs text-slate-400">
            Mapeamento societário e aprendizados de incorporação mantidos <strong class="text-cyan-300">estritamente separados da Base de Fornecedores Externos</strong>
          </p>
        </div>
        <span class="text-xs px-2.5 py-1 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 font-bold">
          {{ intercompanyEntities.length }} entidade(s) • {{ intercompanyLearnings.length }} aprendizado(s)
        </span>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div v-for="ent in intercompanyEntities" :key="ent.cnpj" class="glass-card rounded-xl p-3.5 text-xs space-y-1.5">
          <div class="flex items-start justify-between gap-2">
            <div>
              <div class="font-bold text-white">{{ ent.legalName }}</div>
              <div class="text-[11px] text-slate-400 font-mono">{{ ent.cnpjFormatted }} • {{ ent.municipality }}/{{ ent.uf }}</div>
            </div>
            <span
              class="shrink-0 text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border"
              :class="
                ent.role === 'incorporada'
                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                  : 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40'
              "
            >
              {{ ent.role.replace('_', ' ') }}
            </span>
          </div>
          <div class="text-[11px] text-slate-300">
            <strong>Situação:</strong> {{ ent.registrationStatus }} • <strong>Regime:</strong> {{ ent.taxRegime }}
          </div>
          <div v-if="ent.incorporationDate" class="text-[11px] text-amber-300">
            🔀 Incorporada em {{ ent.incorporationDate }} (efeitos {{ ent.effectiveRetroactiveDate || 'N/D' }})
          </div>
          <p v-if="ent.notes" class="text-[11px] text-slate-400 leading-relaxed">{{ ent.notes }}</p>
        </div>
      </div>

      <div class="space-y-2 pt-2 border-t border-slate-800">
        <h4 class="font-bold text-xs text-cyan-300 uppercase tracking-wider">🧠 Aprendizados Consolidados de Intercompany & Incorporações</h4>
        <div v-for="lrn in intercompanyLearnings" :key="lrn.id" class="bg-slate-900/70 border border-slate-800 rounded-xl p-3.5 text-xs space-y-1">
          <div class="flex items-start justify-between gap-2">
            <div class="font-bold text-white">{{ lrn.title }}</div>
            <button @click="deleteIntercompanyLearning(lrn.id)" class="text-[11px] text-rose-300 hover:underline cursor-pointer shrink-0">Excluir</button>
          </div>
          <p class="text-slate-300 leading-relaxed">{{ lrn.summary }}</p>
          <p class="text-amber-200/90 leading-relaxed"><strong>Reflexo Tributário:</strong> {{ lrn.taxImpactOnBrSuper }}</p>
        </div>
      </div>
    </div>

    <!-- Regras Internas da Contabilidade / Diretoria -->
    <div class="glass-panel rounded-2xl p-5 space-y-4">
      <h3 class="font-bold text-white">📌 Diretrizes & Pareceres Internos da Contabilidade BrSuper</h3>

      <div class="grid grid-cols-1 md:grid-cols-12 gap-3 text-xs">
        <input v-model="newRuleTitle" placeholder="Título (ex: Comodato ONUs / CIAP)" class="md:col-span-4 glass-input rounded-xl px-3 py-2 text-white" />
        <input v-model="newRuleContent" placeholder="Descreva a diretriz interna que a Amonet deve sempre seguir..." class="md:col-span-6 glass-input rounded-xl px-3 py-2 text-white" />
        <button
          @click="addRule"
          class="md:col-span-2 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold cursor-pointer"
        >
          + Salvar Regra
        </button>
      </div>

      <div v-if="rules.length === 0" class="text-xs text-slate-500 py-4 text-center">
        Nenhuma regra interna extra cadastrada. Você também pode enviar <code>#regra &lt;texto&gt;</code> diretamente no grupo WhatsApp.
      </div>

      <div v-else class="space-y-2">
        <div v-for="r in rules" :key="r.id" class="glass-card rounded-xl p-3.5 flex items-center justify-between gap-4">
          <div>
            <div class="text-xs font-bold text-amber-300">{{ r.title }}</div>
            <div class="text-xs text-slate-200 mt-0.5">{{ r.content }}</div>
            <div class="text-[11px] text-slate-500 mt-1">Por {{ r.author }} • {{ new Date(r.createdAt).toLocaleDateString('pt-BR') }}</div>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <button
              @click="toggleRule(r)"
              class="text-[11px] px-2.5 py-1 rounded-lg border font-bold cursor-pointer"
              :class="r.active ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' : 'bg-slate-800 text-slate-400 border-slate-700'"
            >
              {{ r.active ? 'Ativa' : 'Inativa' }}
            </button>
            <button @click="deleteRule(r.id)" class="text-[11px] px-2 py-1 rounded-lg bg-rose-500/10 text-rose-300 border border-rose-500/30 cursor-pointer">
              Excluir
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { apiFetch } from '../services/api';

const companies = ref<any[]>([]);
const rules = ref<any[]>([]);
const intercompanyEntities = ref<any[]>([]);
const intercompanyLearnings = ref<any[]>([]);
const saveMsg = ref('');
const newRuleTitle = ref('');
const newRuleContent = ref('');

const form = ref<any>({
  id: '',
  legalName: '',
  tradeName: '',
  cnpj: '',
  uf: 'MG',
  municipality: 'MG',
  taxRegime: 'lucro_real',
  pisRate: 1.65,
  cofinsRate: 7.6,
  icmsInternalRate: 18,
  issRate: 2,
  primaryActivities: '',
  creditRulesSummary: '',
  reformNotes: '',
  isDefault: false,
});

function selectCompany(c: any) {
  form.value = { ...c };
  saveMsg.value = '';
}

function startNewCompany() {
  form.value = {
    id: '',
    legalName: '',
    tradeName: '',
    cnpj: '',
    uf: 'MG',
    municipality: 'MG',
    taxRegime: 'lucro_real',
    pisRate: 1.65,
    cofinsRate: 7.6,
    icmsInternalRate: 18,
    issRate: 2,
    primaryActivities: '',
    creditRulesSummary: '',
    reformNotes: '',
    isDefault: false,
  };
}

async function loadData() {
  const [compRes, rulesRes, icRes] = await Promise.all([
    apiFetch('/api/companies'),
    apiFetch('/api/tax/rules'),
    apiFetch('/api/intercompany'),
  ]);
  companies.value = compRes.companies || [];
  rules.value = rulesRes.rules || [];
  intercompanyEntities.value = icRes.entities || [];
  intercompanyLearnings.value = icRes.learnings || [];
  if (companies.value.length > 0 && !form.value.id) {
    selectCompany(companies.value.find((c) => c.isDefault) || companies.value[0]);
  }
}

async function deleteIntercompanyLearning(id: string) {
  if (!confirm('Remover este aprendizado de Intercompany/Incorporação?')) return;
  await apiFetch(`/api/intercompany/learnings/${id}`, { method: 'DELETE' });
  await loadData();
}

async function saveCompany() {
  const res = await apiFetch('/api/companies', {
    method: 'POST',
    body: JSON.stringify(form.value),
  });
  companies.value = res.companies || [];
  if (res.company) form.value = { ...res.company };
  saveMsg.value = '✅ Salvo!';
  setTimeout(() => (saveMsg.value = ''), 3000);
}

async function addRule() {
  if (!newRuleContent.value.trim()) return;
  await apiFetch('/api/tax/rules', {
    method: 'POST',
    body: JSON.stringify({ title: newRuleTitle.value || 'Diretriz Contábil BrSuper', content: newRuleContent.value }),
  });
  newRuleTitle.value = '';
  newRuleContent.value = '';
  await loadData();
}

async function toggleRule(r: any) {
  await apiFetch(`/api/tax/rules/${r.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ active: !r.active }),
  });
  await loadData();
}

async function deleteRule(id: string) {
  await apiFetch(`/api/tax/rules/${id}`, { method: 'DELETE' });
  await loadData();
}

onMounted(loadData);
</script>

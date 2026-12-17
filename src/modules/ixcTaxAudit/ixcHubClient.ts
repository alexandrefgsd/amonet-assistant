import { config } from '../../config/env.js';

export type HubBranchTaxRegime = 'lucro_real' | 'lucro_presumido' | 'simples_nacional';

export interface HubBranchInfo {
  filialId: string;
  name: string;
  legalName: string;
  cnpj: string;
  uf: string;
  taxRegime: HubBranchTaxRegime;
  enabled: boolean;
  notes?: string;
}

export interface HubPayableRecord {
  ixcId: string;
  ixcIdNumeric: number;
  filialId: string;
  filialName: string;
  filialCnpj: string;
  filialTaxRegime: HubBranchTaxRegime;
  fornecedorId: string;
  fornecedorNome: string;
  fornecedorCnpjCpf: string;
  fornecedorUf: string;
  fornecedorCidade: string;
  fornecedorTipoPessoa: string;
  dataEmissao: string;
  dataVencimento: string;
  dataLancamento: string;
  valor: number;
  valorAberto: number;
  valorPago: number;
  status: string;
  auditoria: string;
  planejamentoAnaliticoId: string;
  planejamentoAnaliticoNome: string;
  contaPagamento: string;
  numeroDocumento: string;
  numeroNota: string;
  observacoes: string;
  capturedAt: string;
  isSimulated?: boolean;
}

export interface HubDailySnapshot {
  referenceDate: string;
  capturedAt: string;
  mode: 'live' | 'simulation';
  filiaisIncluded: string[];
  watermarkStartId: number;
  watermarkEndId: number;
  totalRecords: number;
  totalValueBrl: number;
  records: HubPayableRecord[];
}

export interface HubHealthStatus {
  reachable: boolean;
  mode: 'ACTIVE_READ_ONLY' | 'STANDBY_NO_CONSUMPTION' | 'UNREACHABLE';
  syncEnabled: boolean;
  ixcConfigured: boolean;
  hubUrl: string;
  branches: HubBranchInfo[];
  watermark: {
    fnApagarLastId: number | null;
    initializedAt: string | null;
    lastDailySyncAt: string | null;
    lastReferenceDate: string | null;
  } | null;
  snapshotsCount: number;
  error?: string;
}

class IxcHubClient {
  private get baseUrl(): string {
    return config.ixcHubUrl.replace(/\/+$/, '');
  }

  private get headers(): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      'X-Hub-Api-Key': config.ixcHubApiKey,
    };
  }

  public async getHealth(): Promise<HubHealthStatus> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(`${this.baseUrl}/api/health`, {
        method: 'GET',
        signal: controller.signal,
      });
      if (!res.ok) {
        return {
          reachable: false,
          mode: 'UNREACHABLE',
          syncEnabled: false,
          ixcConfigured: false,
          hubUrl: this.baseUrl,
          branches: [],
          watermark: null,
          snapshotsCount: 0,
          error: `HTTP ${res.status}`,
        };
      }
      const data: any = await res.json();
      return {
        reachable: true,
        mode: data.mode || (data.syncEnabled ? 'ACTIVE_READ_ONLY' : 'STANDBY_NO_CONSUMPTION'),
        syncEnabled: Boolean(data.syncEnabled),
        ixcConfigured: Boolean(data.ixcConfigured),
        hubUrl: this.baseUrl,
        branches: Array.isArray(data.branches) ? data.branches : [],
        watermark: data.watermark || null,
        snapshotsCount: Number(data.snapshotsCount || 0),
      };
    } catch (err: any) {
      return {
        reachable: false,
        mode: 'UNREACHABLE',
        syncEnabled: false,
        ixcConfigured: false,
        hubUrl: this.baseUrl,
        branches: [],
        watermark: null,
        snapshotsCount: 0,
        error: err?.message || 'IXC Hub inacessível',
      };
    } finally {
      clearTimeout(timer);
    }
  }

  public async fetchDailyPayables(params: {
    date?: string;
    branchIds?: string[];
    simulate?: boolean;
    refresh?: boolean;
  }): Promise<{ ok: boolean; standby?: boolean; snapshot?: HubDailySnapshot; error?: string }> {
    const qs = new URLSearchParams();
    if (params.date) qs.set('date', params.date);
    if (params.branchIds && params.branchIds.length > 0) qs.set('filiais', params.branchIds.join(','));
    if (params.simulate) qs.set('simulate', 'true');
    if (params.refresh) qs.set('refresh', 'true');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try {
      const res = await fetch(`${this.baseUrl}/api/payables/daily?${qs.toString()}`, {
        method: 'GET',
        headers: this.headers,
        signal: controller.signal,
      });
      const data: any = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          ok: false,
          standby: Boolean(data?.standby),
          error: data?.error || `Erro HTTP ${res.status} no IXC Hub`,
        };
      }
      return {
        ok: true,
        snapshot: data.snapshot as HubDailySnapshot,
      };
    } catch (err: any) {
      return {
        ok: false,
        error: `Não foi possível conectar ao IXC Hub (${this.baseUrl}): ${err?.message || err}`,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  public async updateBranches(branches: HubBranchInfo[]): Promise<{ ok: boolean; branches?: HubBranchInfo[]; error?: string }> {
    try {
      const res = await fetch(`${this.baseUrl}/api/config/branches`, {
        method: 'PUT',
        headers: this.headers,
        body: JSON.stringify({ branches }),
      });
      const data: any = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { ok: false, error: data?.error || `Erro HTTP ${res.status}` };
      }
      return { ok: true, branches: data.branches };
    } catch (err: any) {
      return { ok: false, error: err?.message || String(err) };
    }
  }
}

export const ixcHubClient = new IxcHubClient();

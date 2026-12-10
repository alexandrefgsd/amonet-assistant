import { exec } from 'child_process';
import util from 'util';
import { config } from '../config/env.js';

const execAsync = util.promisify(exec);

export interface SystemVersionInfo {
  commit: string;
  message: string;
  branch: string;
  date: string;
}

export interface UpdateResult {
  success: boolean;
  message: string;
  output: string;
  oldCommit?: string;
  newCommit?: string;
  commitMessage?: string;
  updated: boolean;
}

class SystemUpdater {
  private isUpdating = false;

  public async getCurrentVersion(): Promise<SystemVersionInfo> {
    try {
      const { stdout: commit } = await execAsync('git rev-parse --short HEAD');
      const { stdout: message } = await execAsync('git log -1 --pretty=%s');
      const { stdout: branch } = await execAsync('git branch --show-current');
      const { stdout: date } = await execAsync('git log -1 --pretty=%cd --date=format:"%d/%m/%Y %H:%M"');

      return {
        commit: commit.trim(),
        message: message.trim(),
        branch: branch.trim() || 'main',
        date: date.trim(),
      };
    } catch {
      return {
        commit: 'local-dev',
        message: 'Repositório Git ainda não inicializado',
        branch: 'main',
        date: new Date().toLocaleDateString('pt-BR'),
      };
    }
  }

  public async runUpdate(): Promise<UpdateResult> {
    if (this.isUpdating) {
      return {
        success: false,
        message: 'Uma atualização da Amonet já está em andamento. Aguarde...',
        output: '',
        updated: false,
      };
    }

    this.isUpdating = true;
    let fullOutput = '';

    try {
      console.log('[SystemUpdater] Iniciando ciclo de auto-atualização da Amonet...');
      const oldVersion = await this.getCurrentVersion();

      try {
        await execAsync('git fetch origin main');
        const resetRes = await execAsync('git reset --hard origin/main');
        fullOutput += `=== GIT SYNC ===\n${resetRes.stdout}\n${resetRes.stderr}\n\n`;
      } catch (syncErr: any) {
        console.warn('[SystemUpdater] git reset falhou, tentando git pull:', syncErr.message);
        const gitRes = await execAsync('git pull origin main');
        fullOutput += `=== GIT PULL ===\n${gitRes.stdout}\n${gitRes.stderr}\n\n`;
      }

      const npmRes = await execAsync('npm install');
      fullOutput += `=== NPM INSTALL ===\n${npmRes.stdout}\n${npmRes.stderr}\n\n`;

      const buildRes = await execAsync('npm run build');
      fullOutput += `=== NPM BUILD ===\n${buildRes.stdout}\n${buildRes.stderr}\n\n`;

      const newVersion = await this.getCurrentVersion();
      const updated = oldVersion.commit !== newVersion.commit;

      console.log(`[SystemUpdater] Atualização concluída! Versão: ${newVersion.commit}`);
      return {
        success: true,
        message: updated
          ? `Amonet atualizada de ${oldVersion.commit} para ${newVersion.commit}!`
          : `Amonet já estava na versão mais recente (${newVersion.commit}). Recompilação concluída!`,
        output: fullOutput,
        oldCommit: oldVersion.commit,
        newCommit: newVersion.commit,
        commitMessage: newVersion.message,
        updated,
      };
    } catch (err: any) {
      console.error('[SystemUpdater] Erro na atualização:', err);
      return {
        success: false,
        message: `Erro na atualização: ${err.message || 'Falha ao executar comandos'}`,
        output: fullOutput + `\nERRO:\n${err.stdout || ''}\n${err.stderr || err.message}`,
        updated: false,
      };
    } finally {
      this.isUpdating = false;
    }
  }

  public scheduleRestart(delayMs = 1500): void {
    console.log(`[SystemUpdater] Reinicialização do processo "${config.pm2AppName}" agendada em ${delayMs}ms...`);
    setTimeout(() => {
      exec(`pm2 restart ${config.pm2AppName} 2>/dev/null`, (err) => {
        if (err) {
          console.warn(`[SystemUpdater] "pm2 restart ${config.pm2AppName}" falhou. Encerrando processo para reinício...`);
          process.exit(0);
        }
      });
    }, delayMs);
  }
}

export const systemUpdater = new SystemUpdater();

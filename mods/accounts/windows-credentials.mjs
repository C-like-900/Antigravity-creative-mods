// ============================================================================
// Системная интеграция Windows для мода Accounts:
// чтение и запись OAuth-сессии в Windows Credential Manager (`gemini:antigravity`),
// декодирование JWT и тихий перезапуск Antigravity.exe без всплывающих окон.
// ============================================================================

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

// ============================================================================
// 1. Константы таймаутов и путей процесса
// ============================================================================

const CREDENTIAL_READ_TIMEOUT_MS = 8_000;
const CREDENTIAL_WRITE_TIMEOUT_MS = 10_000;
const RESTART_LAUNCH_TIMEOUT_MS = 8_000;
const RESTART_INITIAL_DELAY_MS = 250;
const RESTART_KILL_POLL_INTERVAL_MS = 150;
const RESTART_KILL_WAIT_TIMEOUT_SECONDS = 6;
const RESTART_POST_EXIT_SETTLE_MS = 250;
const ANTIGRAVITY_PROCESS_NAME = 'Antigravity';
const LANGUAGE_SERVER_PROCESS_NAME = 'language_server';
const ANTIGRAVITY_RELAUNCH_ARG = '--remote-debugging-port=0';
const WINDOWS_CREDENTIAL_TARGET = 'gemini:antigravity';
const WINDOWS_CREDENTIAL_USERNAME = 'antigravity';

export const ANTIGRAVITY_CREDENTIAL_TARGET = WINDOWS_CREDENTIAL_TARGET;
export const ANTIGRAVITY_CREDENTIAL_USERNAME = WINDOWS_CREDENTIAL_USERNAME;

/**
 * Возвращает полный путь к `powershell.exe` в системной папке Windows,
 * чтобы запуск через Explorer COM / WMI не зависел от переменной `PATH`.
 */
function resolvePowerShellExecutable() {
  const systemRoot = process.env.SystemRoot || process.env.windir || '';
  if (!systemRoot) {
    return 'powershell.exe';
  }

  const fullPath = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  try {
    if (fs.existsSync(fullPath)) {
      return fullPath;
    }
  } catch {
    // Нет доступа к проверке пути — используем короткое имя из PATH
  }
  return 'powershell.exe';
}

const POWERSHELL_EXECUTABLE = resolvePowerShellExecutable();

// ============================================================================
// 2. Вспомогательные функции
// ============================================================================

/**
 * Экранирует одинарные кавычки для безопасной подстановки строки внутрь PowerShell-литерала.
 */
function escapePowerShellSingleQuoted(value) {
  return String(value || '').replace(/'/g, "''");
}

/**
 * Декодирует payload-часть JWT (`id_token`) без проверки подписи,
 * чтобы извлечь `email` и `name` пользователя при первичном импорте.
 */
export function decodeJwtPayload(jwtToken) {
  try {
    const segments = String(jwtToken || '').split('.');
    if (segments.length < 2) {
      return null;
    }
    const base64Payload = segments[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(Buffer.from(base64Payload, 'base64').toString('utf8'));
  } catch {
    // Некорректный или пустой JWT игнорируем — email можно получить из других полей
    return null;
  }
}

// ============================================================================
// 3. Windows Credential Manager (advapi32.dll CredRead / CredWrite)
// ============================================================================

/**
 * Читает generic-учётную запись из Windows Credential Manager через P/Invoke `CredRead`.
 * Используется при первом запуске для автоматического импорта уже вошедшего аккаунта.
 */
export async function readWindowsCredential(targetName) {
  if (process.platform !== 'win32') {
    return null;
  }

  const safeTarget = escapePowerShellSingleQuoted(targetName);
  const powerShellScript = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;

public class CredReader {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct CREDENTIAL {
        public int Flags;
        public int Type;
        public string TargetName;
        public string Comment;
        public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
        public int CredentialBlobSize;
        public IntPtr CredentialBlob;
        public int Persist;
        public int AttributeCount;
        public IntPtr Attributes;
        public string TargetAlias;
        public string UserName;
    }

    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern bool CredRead(string target, int type, int reservedFlag, out IntPtr credentialPtr);

    [DllImport("advapi32.dll")]
    public static extern void CredFree(IntPtr cred);

    public static string Read(string target) {
        IntPtr credPtr;
        if (!CredRead(target, 1, 0, out credPtr)) return "";
        try {
            CREDENTIAL cred = (CREDENTIAL)Marshal.PtrToStructure(credPtr, typeof(CREDENTIAL));
            byte[] bytes = new byte[cred.CredentialBlobSize];
            Marshal.Copy(cred.CredentialBlob, bytes, 0, cred.CredentialBlobSize);
            return Encoding.UTF8.GetString(bytes);
        } finally {
            CredFree(credPtr);
        }
    }
}
"@
[CredReader]::Read('${safeTarget}')
`;

  try {
    const encodedCommand = Buffer.from(powerShellScript, 'utf16le').toString('base64');
    const { stdout } = await execFileAsync(
      POWERSHELL_EXECUTABLE,
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodedCommand],
      {
        windowsHide: true,
        timeout: CREDENTIAL_READ_TIMEOUT_MS,
        encoding: 'utf8',
      }
    );
    const trimmedOutput = String(stdout || '').trim();
    return trimmedOutput ? JSON.parse(trimmedOutput) : null;
  } catch {
    // Если запись не найдена или PowerShell недоступен, возвращаем null и не мешаем запуску мода
    return null;
  }
}

/**
 * Записывает JSON-строку OAuth-токенов в Windows Credential Manager через `CredWriteW`
 * (тип `CRED_TYPE_GENERIC = 1`, хранение `CRED_PERSIST_LOCAL_MACHINE = 2`).
 */
export async function writeWindowsCredential(targetName, userName, secretString) {
  if (process.platform !== 'win32') {
    return;
  }

  const secretBase64 = Buffer.from(secretString, 'utf8').toString('base64');
  const safeTarget = escapePowerShellSingleQuoted(targetName);
  const safeUserName = escapePowerShellSingleQuoted(userName);

  const powerShellScript = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public class CredWriter {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct CREDENTIAL {
        public int Flags;
        public int Type;
        public string TargetName;
        public string Comment;
        public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
        public int CredentialBlobSize;
        public IntPtr CredentialBlob;
        public int Persist;
        public int AttributeCount;
        public IntPtr Attributes;
        public string TargetAlias;
        public string UserName;
    }

    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern bool CredWrite(ref CREDENTIAL userCredential, uint flags);

    public static void Write(string target, string user, byte[] secretBytes) {
        IntPtr blob = Marshal.AllocHGlobal(secretBytes.Length);
        try {
            Marshal.Copy(secretBytes, 0, blob, secretBytes.Length);
            CREDENTIAL cred = new CREDENTIAL();
            cred.Type = 1;
            cred.TargetName = target;
            cred.UserName = user;
            cred.CredentialBlobSize = secretBytes.Length;
            cred.CredentialBlob = blob;
            cred.Persist = 2;
            if (!CredWrite(ref cred, 0)) {
                throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
            }
        } finally {
            Marshal.FreeHGlobal(blob);
        }
    }
}
"@
$bytes = [Convert]::FromBase64String('${secretBase64}')
[CredWriter]::Write('${safeTarget}', '${safeUserName}', $bytes)
`;

  const encodedCommand = Buffer.from(powerShellScript, 'utf16le').toString('base64');
  await execFileAsync(
    POWERSHELL_EXECUTABLE,
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodedCommand],
    {
      windowsHide: true,
      timeout: CREDENTIAL_WRITE_TIMEOUT_MS,
    }
  );
}

// ============================================================================
// 4. Тихий внепроцессный перезапуск Antigravity.exe
// ============================================================================

/**
 * Ищет исполняемый файл `Antigravity.exe` в стандартных каталогах установки Windows.
 */
function findAntigravityExecutablePath() {
  const localAppData = process.env.LOCALAPPDATA || '';
  const programFiles = process.env.ProgramFiles || '';
  const candidatePaths = [
    localAppData && path.join(localAppData, 'Programs', 'antigravity', 'Antigravity.exe'),
    localAppData && path.join(localAppData, 'Programs', 'Antigravity', 'Antigravity.exe'),
    programFiles && path.join(programFiles, 'Antigravity', 'Antigravity.exe'),
  ].filter(Boolean);

  for (const candidatePath of candidatePaths) {
    try {
      if (fs.existsSync(candidatePath)) {
        return candidatePath;
      }
    } catch {
      // Нет прав на проверку пути — переходим к следующему кандидату
    }
  }

  return '';
}

/**
 * Собирает компактную in-memory PowerShell-команду перезапуска (без временных `.ps1`-файлов):
 * ждёт доставки RPC-ответа, завершает процессы Antigravity и language_server из той же папки,
 * затем заново запускает `Antigravity.exe --remote-debugging-port=0`.
 */
function buildRestartWorkerScript(fallbackExecutablePath) {
  const safeFallbackPath = escapePowerShellSingleQuoted(fallbackExecutablePath);

  return [
    "$ErrorActionPreference='SilentlyContinue'",
    `$exe='${safeFallbackPath}'`,
    `$live=Get-Process '${ANTIGRAVITY_PROCESS_NAME}'|Where-Object{$_.Path}|Select-Object -First 1`,
    'if($live -and (Test-Path -LiteralPath $live.Path)){$exe=$live.Path}',
    'if(-not $exe -or -not (Test-Path -LiteralPath $exe)){exit 1}',
    '$dir=Split-Path -Parent $exe',
    `Start-Sleep -Milliseconds ${RESTART_INITIAL_DELAY_MS}`,
    `$limit=(Get-Date).AddSeconds(${RESTART_KILL_WAIT_TIMEOUT_SECONDS})`,
    `while((Get-Date)-lt $limit){$apps=@(Get-Process '${ANTIGRAVITY_PROCESS_NAME}');if($apps.Count -eq 0){break};$apps|Stop-Process -Force;Start-Sleep -Milliseconds ${RESTART_KILL_POLL_INTERVAL_MS}}`,
    `Get-Process '${LANGUAGE_SERVER_PROCESS_NAME}'|Where-Object{$_.Path -and $_.Path.StartsWith($dir,[StringComparison]::OrdinalIgnoreCase)}|Stop-Process -Force`,
    `Start-Sleep -Milliseconds ${RESTART_POST_EXIT_SETTLE_MS}`,
    `Start-Process -FilePath $exe -WorkingDirectory $dir -ArgumentList '${ANTIGRAVITY_RELAUNCH_ARG}'`,
  ].join('\n');
}

/**
 * Запускает скрытую PowerShell-команду (`-EncodedCommand`, без файлов на диске) ВНЕ Windows Job Object
 * родителя: `language_server.exe` держит `mcp-host.mjs` в Job Object с `KILL_ON_JOB_CLOSE` без
 * `BREAKAWAY_OK`, поэтому прямой дочерний процесс погиб бы вместе с Antigravity до перезапуска.
 * Сначала использует Explorer Desktop COM, а при его недоступности — WMI `Win32_Process.Create`.
 */
export async function launchDetachedPowerShellCommand(workerScript, workingDir) {
  const encodedWorker = Buffer.from(workerScript, 'utf16le').toString('base64');
  const safePowerShellPath = escapePowerShellSingleQuoted(POWERSHELL_EXECUTABLE);
  const safeWorkingDir = escapePowerShellSingleQuoted(workingDir || '');

  const launcherScript = [
    "$ErrorActionPreference = 'Stop'",
    `$powerShellExe = '${safePowerShellPath}'`,
    `$workerArgs = '-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -EncodedCommand ${encodedWorker}'`,
    `$workDir = '${safeWorkingDir}'`,
    '$launched = $false',
    '',
    'try {',
    '  $shellWindows = (New-Object -ComObject Shell.Application).Windows()',
    '  $desktopHwnd = 0',
    '  # CSIDL_DESKTOP = 0, SWC_DESKTOP = 8, SWFO_NEEDDISPATCH = 1, SW_HIDE = 0',
    '  $desktopWindow = $shellWindows.FindWindowSW(0, $null, 8, [ref]$desktopHwnd, 1)',
    '  if ($desktopWindow -and $desktopWindow.Document -and $desktopWindow.Document.Application) {',
    "    $desktopWindow.Document.Application.ShellExecute($powerShellExe, $workerArgs, $workDir, 'open', 0)",
    "    Write-Output 'OK:explorer'",
    '    $launched = $true',
    '  }',
    '} catch {',
    '  # Explorer COM может быть недоступен в неинтерактивной сессии — переходим к WMI',
    '}',
    '',
    'if (-not $launched) {',
    "  $startup = ([wmiclass]'Win32_ProcessStartup').CreateInstance()",
    '  $startup.ShowWindow = 0',
    '  $commandLine = \'"\' + $powerShellExe + \'" \' + $workerArgs',
    "  $wmiDir = if ($workDir) { $workDir } else { $null }",
    "  $wmiResult = ([wmiclass]'Win32_Process').Create($commandLine, $wmiDir, $startup)",
    '  if ($wmiResult -and $wmiResult.ReturnValue -eq 0) {',
    "    Write-Output ('OK:wmi:' + $wmiResult.ProcessId)",
    '    $launched = $true',
    '  } else {',
    "    $returnCode = if ($wmiResult) { $wmiResult.ReturnValue } else { 'null' }",
    "    throw ('WMI Win32_Process.Create failed with ReturnValue=' + $returnCode)",
    '  }',
    '}',
  ].join('\n');

  const encodedLauncher = Buffer.from(launcherScript, 'utf16le').toString('base64');
  const { stdout } = await execFileAsync(
    POWERSHELL_EXECUTABLE,
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodedLauncher],
    {
      windowsHide: true,
      timeout: RESTART_LAUNCH_TIMEOUT_MS,
      encoding: 'utf8',
    }
  );

  const outputLine = String(stdout || '').trim();
  if (outputLine.startsWith('OK:explorer')) {
    return { started: true, method: 'explorer' };
  }
  if (outputLine.startsWith('OK:wmi:')) {
    return { started: true, method: 'wmi' };
  }
  return { started: false, method: null, error: `Unexpected restart launcher output: ${outputLine || '(empty)'}` };
}

/**
 * Планирует полностью скрытый внепроцессный перезапуск `Antigravity.exe` с флагом
 * `--remote-debugging-port=0` (в памяти, без создания временных файлов на диске).
 */
export async function restartAntigravityDesktop() {
  if (process.platform !== 'win32') {
    return { restarted: false, method: null, error: 'Automatic restart is supported only on Windows' };
  }

  const executablePath = findAntigravityExecutablePath();
  const workingDir = executablePath ? path.dirname(executablePath) : '';

  try {
    const workerScript = buildRestartWorkerScript(executablePath);
    const launchResult = await launchDetachedPowerShellCommand(workerScript, workingDir);
    if (!launchResult.started) {
      return {
        restarted: false,
        method: null,
        error: launchResult.error || 'Failed to launch detached restart command',
      };
    }

    return {
      restarted: true,
      method: launchResult.method,
      error: null,
    };
  } catch (error) {
    return {
      restarted: false,
      method: null,
      error: error?.message || String(error),
    };
  }
}

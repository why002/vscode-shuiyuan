import * as vscode from 'vscode';
import * as crypto from 'node:crypto';
import { getSiteUrl } from './config';
import { openExternalLink } from './openLink';

const SECRET_API_KEY = 'shuiyuan.apiKey';
const SECRET_PRIVATE_KEY = 'shuiyuan.privateKeyPem';
const STATE_CLIENT_ID = 'shuiyuan.clientId';
const STATE_USERNAME = 'shuiyuan.username';
const STATE_SITE_ORIGIN = 'shuiyuan.siteOrigin';

const USER_AGENT = 'vscode-shuiyuan/0.1.0';

export interface AuthState {
  loggedIn: boolean;
  username?: string;
  siteUrl: string;
}

class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export class AuthService implements vscode.Disposable {
  private apiKey?: string;
  private clientId?: string;
  private username?: string;
  private readonly emitter = new vscode.EventEmitter<AuthState>();
  readonly onDidChange = this.emitter.event;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly log: (message: string) => void,
  ) {}

  async initialize(): Promise<void> {
    const siteUrl = getSiteUrl();
    const storedKey = await this.context.secrets.get(SECRET_API_KEY);
    const storedOrigin = this.context.globalState.get<string>(STATE_SITE_ORIGIN);

    if (storedKey && storedOrigin === siteUrl) {
      this.apiKey = storedKey;
      this.clientId = this.context.globalState.get<string>(STATE_CLIENT_ID);
      this.username = this.context.globalState.get<string>(STATE_USERNAME);
    } else {
      this.apiKey = undefined;
      this.clientId = undefined;
      this.username = undefined;
      if (storedKey && storedOrigin && storedOrigin !== siteUrl) {
        this.log(`站点已从 ${storedOrigin} 切换到 ${siteUrl}，需要重新登录`);
      }
    }
    this.emitter.fire(this.state());
  }

  get isLoggedIn(): boolean {
    return Boolean(this.apiKey);
  }

  getUsername(): string | undefined {
    return this.username;
  }

  state(): AuthState {
    return { loggedIn: Boolean(this.apiKey), username: this.username, siteUrl: getSiteUrl() };
  }

  headers(): Record<string, string> {
    if (!this.apiKey) {
      return {};
    }
    const headers: Record<string, string> = { 'User-Api-Key': this.apiKey };
    if (this.clientId) {
      headers['User-Api-Client-Id'] = this.clientId;
    }
    return headers;
  }

  setUsername(name: string): void {
    this.username = name;
    void this.context.globalState.update(STATE_USERNAME, name);
    this.emitter.fire(this.state());
  }

  async login(): Promise<void> {
    const siteUrl = getSiteUrl();
    try {
      await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: '水源登录', cancellable: true },
        async (progress, token) => {
          const { publicKeyPem, privateKeyPem } = generateKeyPair();
          const clientId = crypto.createHash('sha256').update(publicKeyPem).digest('hex');
          const nonce = crypto.randomBytes(16).toString('hex');

          const device = await postJson(`${siteUrl}/user-api-key/device`, {
            nonce,
            scopes: 'read,write',
            client_id: clientId,
            application_name: 'VS Code 水源',
            public_key: publicKeyPem,
            padding: 'pkcs1',
          });

          const deviceCode = String(device?.device_code ?? '');
          const userCode = String(device?.user_code ?? '');
          const verificationUri = String(device?.verification_uri_with_request ?? device?.verification_uri ?? '');
          const expiresIn = Number(device?.expires_in ?? 600);
          let intervalMs = Math.max(Number(device?.interval ?? 5), 3) * 1000;

          if (!deviceCode || !verificationUri) {
            throw new Error('水源返回的授权信息不完整');
          }

          let copied = false;
          try {
            await vscode.env.clipboard.writeText(userCode);
            copied = true;
            this.log('已将设备码复制到剪贴板');
          } catch {
            // 剪贴板不可用时仍可通过提示按钮复制
          }

          progress.report({ message: `浏览器已打开，设备码：${userCode}` });
          try {
            await openExternalLink(verificationUri);
          } catch {
            // 打开失败时用户仍可复制设备码手动访问
          }
          const notice = copied
            ? `请在浏览器中完成水源授权。设备码 ${userCode} 已复制到剪贴板`
            : `请在浏览器中完成水源授权。设备码：${userCode}`;
          void vscode.window
            .showInformationMessage(notice, '复制设备码', '重新打开浏览器')
            .then(async (choice) => {
              if (choice === '复制设备码') {
                await vscode.env.clipboard.writeText(userCode);
              } else if (choice === '重新打开浏览器') {
                await openExternalLink(verificationUri);
              }
            });

          const deadline = Date.now() + expiresIn * 1000;
          let networkFailures = 0;

          while (Date.now() < deadline) {
            await cancellableSleep(intervalMs, token);
            progress.report({ message: `等待授权…（设备码：${userCode}）` });

            let result: DeviceResponse;
            try {
              result = await postJson(`${siteUrl}/user-api-key/device/poll`, { device_code: deviceCode });
              networkFailures = 0;
            } catch (error) {
              if (error instanceof HttpError && error.status === 429) {
                intervalMs = Math.min(intervalMs * 2, 30_000);
                continue;
              }
              networkFailures += 1;
              if (networkFailures >= 3) {
                throw error;
              }
              continue;
            }

            const status = String(result?.status ?? '');
            if (status === 'authorization_pending') {
              continue;
            }
            if (status === 'authorized') {
              const payload = String(result?.payload ?? '');
              const decrypted = crypto.privateDecrypt(
                { key: privateKeyPem, padding: crypto.constants.RSA_PKCS1_PADDING },
                Buffer.from(payload, 'base64'),
              );
              const data = JSON.parse(decrypted.toString('utf8')) as { key?: string; nonce?: string };
              if (!data.key) {
                throw new Error('授权结果缺少 API Key');
              }
              if (data.nonce !== nonce) {
                throw new Error('授权结果校验失败（nonce 不匹配），已放弃保存');
              }

              await this.context.secrets.store(SECRET_API_KEY, data.key);
              await this.context.secrets.store(SECRET_PRIVATE_KEY, privateKeyPem);
              await this.context.globalState.update(STATE_CLIENT_ID, clientId);
              await this.context.globalState.update(STATE_SITE_ORIGIN, siteUrl);

              this.apiKey = data.key;
              this.clientId = clientId;
              this.username = await this.fetchUsername(siteUrl, data.key, clientId);
              await this.context.globalState.update(STATE_USERNAME, this.username);
              this.emitter.fire(this.state());
              this.log(`登录成功${this.username ? `：${this.username}` : ''}`);
              void vscode.window.showInformationMessage(`已登录水源${this.username ? `：${this.username}` : ''}`);
              return;
            }
            if (status === 'access_denied') {
              throw new Error('你在浏览器中拒绝了此次授权');
            }
            if (status === 'expired_token') {
              throw new Error('授权码已过期，请重新登录');
            }
            throw new Error(`未知的授权状态：${status || '空'}`);
          }

          throw new Error('登录超时，请重试');
        },
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.log(`登录失败：${message}`);
      if (!message.includes('取消')) {
        await vscode.window.showErrorMessage(`登录失败：${message}`);
      }
      throw error;
    }
  }

  async clear(): Promise<void> {
    await this.context.secrets.delete(SECRET_API_KEY);
    await this.context.secrets.delete(SECRET_PRIVATE_KEY);
    await this.context.globalState.update(STATE_CLIENT_ID, undefined);
    await this.context.globalState.update(STATE_USERNAME, undefined);
    await this.context.globalState.update(STATE_SITE_ORIGIN, undefined);
    this.apiKey = undefined;
    this.clientId = undefined;
    this.username = undefined;
    this.emitter.fire(this.state());
    this.log('已退出登录');
  }

  private async fetchUsername(siteUrl: string, key: string, clientId: string): Promise<string | undefined> {
    try {
      const response = await fetch(`${siteUrl}/session/current.json`, {
        headers: {
          Accept: 'application/json',
          'User-Agent': USER_AGENT,
          'User-Api-Key': key,
          'User-Api-Client-Id': clientId,
        },
      });
      if (!response.ok) {
        return undefined;
      }
      const data = (await response.json()) as { current_user?: { username?: string } };
      return data?.current_user?.username ? String(data.current_user.username) : undefined;
    } catch {
      return undefined;
    }
  }

  dispose(): void {
    this.emitter.dispose();
  }
}

export async function ensureLoggedIn(auth: AuthService): Promise<boolean> {
  if (auth.isLoggedIn) {
    return true;
  }
  const choice = await vscode.window.showInformationMessage('需要先登录水源社区', '登录');
  if (choice === '登录') {
    try {
      await auth.login();
    } catch {
      // 登录流程内部已提示错误
    }
  }
  return auth.isLoggedIn;
}

function generateKeyPair(): { publicKeyPem: string; privateKeyPem: string } {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return { publicKeyPem: String(publicKey), privateKeyPem: String(privateKey) };
}

interface DeviceResponse {
  status?: string;
  payload?: string;
  device_code?: string;
  user_code?: string;
  verification_uri?: string;
  verification_uri_with_request?: string;
  expires_in?: number;
  interval?: number;
  errors?: unknown[];
}

async function postJson(url: string, body: unknown): Promise<DeviceResponse> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': USER_AGENT,
      },
      body: JSON.stringify(body),
    });
  } catch (error) {
    throw new HttpError(0, `无法连接水源：${error instanceof Error ? error.message : String(error)}`);
  }

  const text = await response.text();
  let data: DeviceResponse = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = {};
    }
  }
  if (!response.ok) {
    const errors = Array.isArray(data?.errors) ? data.errors.join('；') : '';
    throw new HttpError(response.status, errors || `HTTP ${response.status}`);
  }
  return data;
}

function cancellableSleep(ms: number, token: vscode.CancellationToken): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (token.isCancellationRequested) {
      reject(new Error('你取消了登录'));
      return;
    }
    const timer = setTimeout(() => {
      subscription.dispose();
      resolve();
    }, ms);
    const subscription = token.onCancellationRequested(() => {
      clearTimeout(timer);
      subscription.dispose();
      reject(new Error('你取消了登录'));
    });
  });
}

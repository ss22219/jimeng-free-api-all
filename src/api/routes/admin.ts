import fs from 'fs-extra';
import path from 'path';
import { randomUUID } from 'crypto';
import _ from 'lodash';

import Request from '@/lib/request/Request.ts';
import Response from '@/lib/response/Response.ts';
import { getTokenLiveStatus, getCredit } from '@/api/controllers/core.ts';

interface AccountRecord {
    id: string;
    name: string;
    token: string;
    region?: string;
    vip?: boolean;
    enabled: boolean;
    note?: string;
    live?: boolean | null;
    points?: number | null;
    lastCheckedAt?: string | null;
    lastPointsAt?: string | null;
    createdAt: string;
    updatedAt: string;
}

const DATA_FILE = process.env.JIMENG_ACCOUNTS_FILE || path.resolve(process.cwd(), 'configs', 'accounts.json');
const ADMIN_KEY = process.env.ADMIN_KEY || process.env.JIMENG_ADMIN_KEY || '';

function now() {
    return new Date().toISOString();
}

function maskToken(token: string) {
    if (!token) return '';
    if (token.length <= 12) return token.slice(0, 3) + '***';
    return token.slice(0, 6) + '...' + token.slice(-6);
}

async function readAccounts(): Promise<AccountRecord[]> {
    await fs.ensureDir(path.dirname(DATA_FILE));
    if (!(await fs.pathExists(DATA_FILE))) return [];
    const data = await fs.readJson(DATA_FILE).catch(() => []);
    return Array.isArray(data) ? data : [];
}

async function writeAccounts(accounts: AccountRecord[]) {
    await fs.ensureDir(path.dirname(DATA_FILE));
    await fs.writeJson(DATA_FILE, accounts, { spaces: 2 });
}

function assertAdmin(request: Request) {
    if (!ADMIN_KEY) return;
    const key = request.headers['x-admin-key'] || request.headers['authorization']?.replace(/^Bearer\s+/i, '') || request.query.key;
    if (key !== ADMIN_KEY) throw new Error('Unauthorized admin request');
}

function sanitizeInput(input: any, old?: AccountRecord): AccountRecord {
    const ts = now();
    const token = _.trim(input.token ?? old?.token ?? '');
    if (!token) throw new Error('token is required');
    return {
        id: old?.id || randomUUID(),
        name: _.trim(input.name ?? old?.name ?? '') || maskToken(token),
        token,
        region: _.trim(input.region ?? old?.region ?? '') || undefined,
        vip: Boolean(input.vip ?? old?.vip ?? false),
        enabled: input.enabled === undefined ? (old?.enabled ?? true) : Boolean(input.enabled),
        note: _.trim(input.note ?? old?.note ?? '') || undefined,
        live: old?.live ?? null,
        points: old?.points ?? null,
        lastCheckedAt: old?.lastCheckedAt ?? null,
        lastPointsAt: old?.lastPointsAt ?? null,
        createdAt: old?.createdAt || ts,
        updatedAt: ts,
    };
}

function html() {
    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Jimeng Account Pool</title>
<style>
body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;margin:0;background:#f6f7f9;color:#111}.wrap{max-width:1180px;margin:0 auto;padding:28px}h1{margin:0 0 8px;font-size:28px}.sub{color:#666;margin-bottom:20px}.card{background:white;border-radius:14px;box-shadow:0 4px 18px #00000012;padding:18px;margin-bottom:16px}.row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}input,textarea,select{border:1px solid #ddd;border-radius:10px;padding:10px;font-size:14px;background:white}input[type=text],textarea{min-width:220px}textarea{width:420px;height:42px}.token{width:430px}.btn{border:0;border-radius:10px;padding:10px 14px;cursor:pointer;background:#111;color:white}.btn.secondary{background:#e9eaee;color:#111}.btn.danger{background:#e5484d}.btn.green{background:#20a162}.muted{color:#777}.pill{display:inline-block;padding:4px 8px;border-radius:999px;background:#eee;font-size:12px}.ok{background:#ddf7e8;color:#087a36}.bad{background:#ffe1e1;color:#b42318}.off{background:#eee;color:#666}table{width:100%;border-collapse:collapse}th,td{border-bottom:1px solid #eee;padding:10px;text-align:left;vertical-align:top}th{font-size:12px;color:#777}code{background:#f1f2f4;border-radius:6px;padding:2px 5px}.small{font-size:12px}.actions{display:flex;gap:6px;flex-wrap:wrap}.right{margin-left:auto}.copybox{width:100%;font-family:ui-monospace,SFMono-Regular,Consolas,monospace}.hidden{display:none}
</style>
</head>
<body><div class="wrap">
<h1>Jimeng 账号池管理</h1><div class="sub">管理 sessionid、检查有效性、查询积分，并生成 Authorization token pool。</div>
<div class="card"><div class="row"><input id="adminKey" type="text" placeholder="Admin Key（如已配置 ADMIN_KEY）"/><button class="btn secondary" onclick="saveKey()">保存 Key</button><button class="btn" onclick="load()">刷新</button><button class="btn green" onclick="checkAll()">全量检测</button><button class="btn green" onclick="pointsAll()">全量查积分</button></div></div>
<div class="card"><h3>添加账号</h3><div class="row"><input id="name" type="text" placeholder="名称/备注名"/><input id="region" type="text" placeholder="地区，如 CN/SG/HK"/><label><input id="vip" type="checkbox"/> VIP</label><label><input id="enabled" type="checkbox" checked/> 启用</label></div><div class="row" style="margin-top:10px"><input id="token" class="token" type="text" placeholder="sessionid，国际版可带 sg-/hk- 前缀"/><textarea id="note" placeholder="备注"></textarea><button class="btn" onclick="addAccount()">添加</button></div></div>
<div class="card"><h3>Token Pool</h3><div class="row"><button class="btn secondary" onclick="loadPool(false)">全部启用账号</button><button class="btn secondary" onclick="loadPool(true)">仅 live=true</button><button class="btn" onclick="copyPool()">复制 Authorization</button></div><textarea id="pool" class="copybox" style="height:70px;margin-top:10px" readonly></textarea></div>
<div class="card"><h3>账号列表</h3><div id="list" class="muted">Loading...</div></div>
</div>
<script>
const $ = id => document.getElementById(id);
let accounts = [];
function key(){return localStorage.getItem('jimeng_admin_key')||''}
function saveKey(){localStorage.setItem('jimeng_admin_key',$('adminKey').value);load()}
function headers(){const h={'Content-Type':'application/json'}; if(key()) h['X-Admin-Key']=key(); return h}
async function api(url,opt={}){const r=await fetch(url,{...opt,headers:{...headers(),...(opt.headers||{})}}); const txt=await r.text(); let j; try{j=JSON.parse(txt)}catch{throw new Error(txt)}; if(!r.ok||j.code){throw new Error(j.message||j.error||txt)}; return j.data??j}
function esc(s){return String(s??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]))}
function livePill(a){if(a.live===true)return '<span class="pill ok">live</span>'; if(a.live===false)return '<span class="pill bad">dead</span>'; return '<span class="pill off">unknown</span>'}
async function load(){ $('adminKey').value=key(); accounts=await api('/admin/api/accounts'); render(); loadPool(false).catch(()=>{}) }
function render(){ if(!accounts.length){$('list').innerHTML='暂无账号';return} $('list').innerHTML='<table><thead><tr><th>名称</th><th>状态</th><th>Token</th><th>积分</th><th>备注</th><th>操作</th></tr></thead><tbody>'+accounts.map(a=>'<tr><td><b>'+esc(a.name)+'</b><br><span class="small muted">'+esc(a.region||'')+(a.vip?' · VIP':'')+'</span></td><td>'+livePill(a)+' '+(a.enabled?'<span class="pill ok">enabled</span>':'<span class="pill off">disabled</span>')+'<br><span class="small muted">'+esc(a.lastCheckedAt||'')+'</span></td><td><code>'+esc(a.maskedToken)+'</code></td><td>'+esc(a.points??'-')+'<br><span class="small muted">'+esc(a.lastPointsAt||'')+'</span></td><td>'+esc(a.note||'')+'</td><td><div class="actions"><button class="btn secondary" onclick="checkOne(\''+a.id+'\')">检测</button><button class="btn secondary" onclick="pointsOne(\''+a.id+'\')">积分</button><button class="btn secondary" onclick="toggleOne(\''+a.id+'\','+(!a.enabled)+')">'+(a.enabled?'禁用':'启用')+'</button><button class="btn danger" onclick="delOne(\''+a.id+'\')">删除</button></div></td></tr>').join('')+'</tbody></table>'}
async function addAccount(){await api('/admin/api/accounts',{method:'POST',body:JSON.stringify({name:$('name').value,token:$('token').value,region:$('region').value,vip:$('vip').checked,enabled:$('enabled').checked,note:$('note').value})}); $('token').value=''; $('note').value=''; await load()}
async function checkOne(id){await api('/admin/api/accounts/'+id+'/check',{method:'POST'}); await load()}
async function pointsOne(id){await api('/admin/api/accounts/'+id+'/points',{method:'POST'}); await load()}
async function checkAll(){await api('/admin/api/check-all',{method:'POST'}); await load()}
async function pointsAll(){await api('/admin/api/points-all',{method:'POST'}); await load()}
async function toggleOne(id,enabled){await api('/admin/api/accounts/'+id,{method:'PATCH',body:JSON.stringify({enabled})}); await load()}
async function delOne(id){if(confirm('删除这个账号？')){await api('/admin/api/accounts/'+id,{method:'DELETE'}); await load()}}
async function loadPool(onlyLive){const p=await api('/admin/api/token-pool?onlyLive='+(onlyLive?'1':'0')); $('pool').value=p.authorization}
async function copyPool(){await navigator.clipboard.writeText($('pool').value); alert('已复制')}
load().catch(e=>{$('list').innerHTML='<span class="bad pill">'+esc(e.message)+'</span>'});
</script></body></html>`;
}

function publicAccount(a: AccountRecord) {
    return { ...a, maskedToken: maskToken(a.token) };
}

async function findAccount(id: string) {
    const accounts = await readAccounts();
    const index = accounts.findIndex(a => a.id === id);
    if (index < 0) throw new Error('account not found');
    return { accounts, account: accounts[index], index };
}

async function checkAccount(account: AccountRecord) {
    account.live = await getTokenLiveStatus(account.token);
    account.lastCheckedAt = now();
    account.updatedAt = now();
    return account;
}

async function pointsAccount(account: AccountRecord) {
    account.points = await getCredit(account.token);
    account.lastPointsAt = now();
    account.updatedAt = now();
    return account;
}

export default {
    prefix: '/admin',
    get: {
        '/': async (_request: Request) => new Response(html(), { type: 'html', headers: { Expires: '-1' } }),
        '/api/accounts': async (request: Request) => {
            assertAdmin(request);
            return (await readAccounts()).map(publicAccount);
        },
        '/api/token-pool': async (request: Request) => {
            assertAdmin(request);
            const onlyLive = ['1', 'true', 'yes'].includes(String(request.query.onlyLive || '').toLowerCase());
            const accounts = (await readAccounts()).filter(a => a.enabled && (!onlyLive || a.live === true));
            const token = accounts.map(a => a.token).join(',');
            return {
                count: accounts.length,
                token,
                authorization: token ? `Bearer ${token}` : '',
            };
        },
    },
    post: {
        '/api/accounts': async (request: Request) => {
            assertAdmin(request);
            const accounts = await readAccounts();
            const account = sanitizeInput(request.body);
            accounts.push(account);
            await writeAccounts(accounts);
            return publicAccount(account);
        },
        '/api/accounts/:id/check': async (request: Request) => {
            assertAdmin(request);
            const { accounts, account, index } = await findAccount(request.params.id);
            accounts[index] = await checkAccount(account);
            await writeAccounts(accounts);
            return publicAccount(accounts[index]);
        },
        '/api/accounts/:id/points': async (request: Request) => {
            assertAdmin(request);
            const { accounts, account, index } = await findAccount(request.params.id);
            accounts[index] = await pointsAccount(account);
            await writeAccounts(accounts);
            return publicAccount(accounts[index]);
        },
        '/api/check-all': async (request: Request) => {
            assertAdmin(request);
            const accounts = await readAccounts();
            for (const account of accounts) {
                if (!account.enabled) continue;
                try { await checkAccount(account); }
                catch { account.live = false; account.lastCheckedAt = now(); account.updatedAt = now(); }
            }
            await writeAccounts(accounts);
            return accounts.map(publicAccount);
        },
        '/api/points-all': async (request: Request) => {
            assertAdmin(request);
            const accounts = await readAccounts();
            for (const account of accounts) {
                if (!account.enabled) continue;
                try { await pointsAccount(account); }
                catch { account.points = null; account.lastPointsAt = now(); account.updatedAt = now(); }
            }
            await writeAccounts(accounts);
            return accounts.map(publicAccount);
        },
    },
    patch: {
        '/api/accounts/:id': async (request: Request) => {
            assertAdmin(request);
            const { accounts, account, index } = await findAccount(request.params.id);
            const updated = sanitizeInput({ ...account, ...request.body }, account);
            updated.live = request.body.live === undefined ? account.live : request.body.live;
            updated.points = request.body.points === undefined ? account.points : request.body.points;
            updated.lastCheckedAt = account.lastCheckedAt;
            updated.lastPointsAt = account.lastPointsAt;
            accounts[index] = updated;
            await writeAccounts(accounts);
            return publicAccount(updated);
        },
    },
    delete: {
        '/api/accounts/:id': async (request: Request) => {
            assertAdmin(request);
            const accounts = await readAccounts();
            const next = accounts.filter(a => a.id !== request.params.id);
            if (next.length === accounts.length) throw new Error('account not found');
            await writeAccounts(next);
            return { ok: true };
        },
    },
};

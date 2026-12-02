// src/admin/iputil.js - 客户端来源 IP（对应参考 server/iputil.py）
//
// 默认直接取 TCP 对端：管理端本机直连时这就是真实来源。
//
// 挂反代（宝塔 / nginx → 127.0.0.1:9081，或 Docker 端口映射）后，TCP 对端
// 恒为代理地址，登录限流与失败锁定（键 ip|username）会对所有访问者共用一个
// 桶——匿名者连错 5 次就能把管理员锁在外面，审计里的 ip 也全是代理。
// 设 DUMATE_TRUST_PROXY=1 后改读代理头，但**只在对端是回环/内网地址时**才信：
// 公网直连的请求自带的 X-Forwarded-For 是可伪造的，不能用来换限流桶。
function stripV4Mapped(raw) {
  const s = String(raw || '').trim();
  return s.startsWith('::ffff:') ? s.slice(7) : s;
}

function isPrivatePeer(ip) {
  if (!ip) return false;
  if (ip === '::1' || ip.startsWith('127.')) return true;
  if (ip.startsWith('10.') || ip.startsWith('192.168.')) return true;
  const m = ip.match(/^172\.(\d+)\./);
  if (m && Number(m[1]) >= 16 && Number(m[1]) <= 31) return true;
  return /^f[cd][0-9a-f]{2}:/i.test(ip); // IPv6 ULA
}

function trustProxy() {
  return process.env.DUMATE_TRUST_PROXY === '1';
}

function clientIP(req) {
  const peer = stripV4Mapped(req.socket && req.socket.remoteAddress);
  if (!trustProxy() || !isPrivatePeer(peer)) return peer;
  const h = req.headers || {};
  const real = stripV4Mapped(h['x-real-ip']);
  if (real) return real;
  // X-Forwarded-For 取最右一跳：那是离我们最近的代理写入的，左侧可被客户端伪造
  const xff = String(h['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
  return xff.length ? stripV4Mapped(xff[xff.length - 1]) : peer;
}

/** 请求是否经 HTTPS 到达（直连 TLS，或可信代理声明的 X-Forwarded-Proto） */
function isHttps(req) {
  if (req.socket && req.socket.encrypted) return true;
  if (!trustProxy() || !isPrivatePeer(stripV4Mapped(req.socket && req.socket.remoteAddress))) return false;
  const proto = String((req.headers || {})['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return proto === 'https';
}

module.exports = { clientIP, isHttps, isPrivatePeer };

// Threads 發文（2026-12-04，子代理實作）。registerThreads(route) 掛 /fb/threads/* 路由；adminThreads 掛管理頁；threadsCron 每日續期權杖。
export function registerThreads(route) { /* 子代理 T 實作 */ }
export async function adminThreads(request, env, path, who) { return null; }
export async function threadsCron(env, now) { /* 子代理 T 實作：長效權杖續期 */ }

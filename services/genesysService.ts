
import { UnifiedDataPoint, Region, GenesysCredentials, AgentPerformance, WrapUpData, BranchData, CallerData, ForecastData, ReasonBranchData, CustomerConversation, InteractionRecord } from "../types";

let accessToken: string | null = null;
let tokenExpiry: number = 0;
let detectedRegion: string | null = null;
const userCache: Record<string, string> = {};

const SL_THRESHOLD_MS = 10000;

const normalizeDNIS = (dnis: string): string => {
  if (!dnis) return "";
  const digits = dnis.replace(/\D/g, '');
  return digits.slice(-10);
};

const DNIS_TO_BRANCH: Record<string, string> = {
  "7734011011": "Al-Dolai", "7735011011": "Al-Dolai", "7834011011": "Al-Dolai", "7835011011": "Al-Dolai",
  "7742101010": "Al-Krada", "7746101010": "Al-Krada", "7842101010": "Al-Krada", "7846101010": "Al-Krada",
  "7736121212": "Al-Sadr - Tawn Hyp.", "7737121212": "Al-Sadr - Tawn Hyp.", "7836121212": "Al-Sadr - Tawn Hyp.", "7837121212": "Al-Sadr - Tawn Hyp.",
  "7732224446": "ElMansour", "7732224447": "ElMansour", "7832224447": "ElMansour", "7852224447": "ElMansour",
  "7722900007": "Palestine St.", "7822400007": "Palestine St.", "7822900007": "Palestine St.", "7722400007": "Palestine St.",
  "7734171717": "Palestine St. - Tawn Hyp.", "7735171717": "Palestine St. - Tawn Hyp.", "7834171717": "Palestine St. - Tawn Hyp.", "7835171717": "Palestine St. - Tawn Hyp.",
  "7746161616": "Salehia - Tawn Hyp.", "7747161616": "Salehia - Tawn Hyp.", "7846161616": "Salehia - Tawn Hyp.", "7847161616": "Salehia - Tawn Hyp.",
  "7736141414": "Al Jamiya", "7737141414": "Al Jamiya", "7836141414": "Al Jamiya", "7837141414": "Al Jamiya",
  "7750000403": "Zayouna", "7750000406": "Zayouna", "7850000403": "Zayouna", "7850000406": "Zayouna",
};

const WRAP_UP_MAPPING: Record<string, string> = {
  "c649a66b-38c9-4ef5-b022-3445b061e5a0": "Order Placed طلب",
  "7553e655-f4b2-44d9-9037-407d0ec9d5f6": "Delay In Delivery تأخير في الطلب",
  "332220a7-576d-47fb-9b33-55ee16998fd9": "Order Canceled الغاء طلب",
  "d3244924-1997-45bf-8df4-9a1ef95105e3": "Complaint مشكلة في طلب",
  "6f6652bc-5a15-4080-93c1-50c86ccec218": "Inquiry استعلام",
  "ININ-WRAP-UP-TIMEOUT": "ININ-WRAP-UP-TIMEOUT",
  "6c340a6b-f981-4a24-aa7e-980533cb841e": "Missed or Wrong Call رقم خاطئ او مكالمة فائته"
};

const getProxiedUrl = (url: string, proxy?: string) => {
  if (!proxy || proxy.trim() === '' || proxy === 'DIRECT') return url;
  const cleanProxy = proxy.trim();
  // Append cache buster to every proxied request
  const separator = url.includes('?') ? '&' : '?';
  const cacheBustedUrl = `${url}${separator}_cb=${Date.now()}`;
  return `${cleanProxy}${encodeURIComponent(cacheBustedUrl)}`;
};

const base64Encode = (str: string): string => {
  try { return btoa(unescape(encodeURIComponent(str))); } catch (e) { return btoa(str); }
};

const formatISO = (date: Date) => date.toISOString().split('.')[0] + 'Z';

const getBaghdadInfo = (date: Date) => {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Baghdad',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hourCycle: 'h23'
  });
  const parts = formatter.formatToParts(date);
  const get = (type: string) => parts.find(p => p.type === type)?.value || '0';
  
  const hour = parseInt(get('hour'));
  const minute = parseInt(get('minute'));
  const day = get('day');
  const month = get('month');
  const year = get('year');
  
  let bizDate = new Date(Date.UTC(parseInt(year), parseInt(month) - 1, parseInt(day)));
  if (hour < 3) {
    bizDate.setUTCDate(bizDate.getUTCDate() - 1);
  }
  
  return {
    hour,
    minute,
    fullDate: `${year}-${month}-${day}`,
    bizDayStr: bizDate.toISOString().split('T')[0],
    intervalKey: `${year}-${month}-${day} ${hour.toString().padStart(2, '0')}:${minute >= 30 ? '30' : '00'}`
  };
};

export const getAccessToken = async (creds: GenesysCredentials): Promise<{token: string, region: string}> => {
  if (accessToken && Date.now() < tokenExpiry && detectedRegion === creds.region) {
    return { token: accessToken, region: detectedRegion };
  }
  
  const authUrl = `https://login.${creds.region}/oauth/token`;
  const targetUrl = getProxiedUrl(authUrl, creds.proxyUrl);
  const authHeader = `Basic ${base64Encode(`${creds.clientId.trim()}:${creds.clientSecret.trim()}`)}`;
  
  try {
    const response = await fetch(targetUrl, {
      method: 'POST',
      headers: { 'Authorization': authHeader, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=client_credentials'
    });

    if (!response.ok) {
      clearToken();
      throw new Error(`Authentication Failed: ${response.status}`);
    }
    const data = await response.json();
    accessToken = data.access_token;
    tokenExpiry = Date.now() + (data.expires_in * 1000) - 60000;
    detectedRegion = creds.region;
    return { token: accessToken!, region: detectedRegion! };
  } catch (err) {
    clearToken();
    throw err;
  }
};

const fetchUserNames = async (creds: GenesysCredentials, userIds: string[]): Promise<void> => {
  const missingIds = userIds.filter(id => !userCache[id]);
  if (missingIds.length === 0) return;
  const { token, region } = await getAccessToken(creds);
  const url = getProxiedUrl(`https://api.${region}/api/v2/users/search`, creds.proxyUrl);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ pageSize: 100, query: [{ type: "EXACT", fields: ["id"], values: missingIds }] })
    });
    if (res.ok) {
      const data = await res.json();
      data.results?.forEach((u: any) => { userCache[u.id] = u.name; });
    }
  } catch (e) {}
};

export const getQueueIdByName = async (creds: GenesysCredentials, queueName: string): Promise<{queueId: string, actualRegion: string}> => {
  const { token, region } = await getAccessToken(creds);
  const queueUrl = getProxiedUrl(`https://api.${region}/api/v2/routing/queues?name=${encodeURIComponent(queueName.trim())}`, creds.proxyUrl);
  const response = await fetch(queueUrl, { headers: { 'Authorization': `Bearer ${token}` } });
  if (!response.ok) {
    if (response.status === 401) clearToken();
    throw new Error(`Queue lookup failed: ${response.status}`);
  }
  const data = await response.json();
  const queue = data.entities?.find((q: any) => q.name.toLowerCase() === queueName.toLowerCase());
  if (queue) return { queueId: queue.id, actualRegion: region };
  throw new Error(`Queue '${queueName}' not found.`);
};

export const fetchRealtimeMetrics = async (creds: GenesysCredentials, queueId: string, activeRegion: string, startDateStr?: string, endDateStr?: string): Promise<{ history: UnifiedDataPoint[], agents: AgentPerformance[], topCallers: CallerData[], wrapUpData: WrapUpData[], branchData: BranchData[], reasonBranchData: ReasonBranchData[], customerConversations: CustomerConversation[] }> => {
  const { token } = await getAccessToken(creds);
  const startStr = startDateStr || new Date().toISOString().split('T')[0];
  const endStr = endDateStr || startStr;
  const startDate = new Date(startStr);
  const endDate = new Date(endStr);
  
  const dailyIntervalConfigs: { interval: string }[] = [];
  let current = new Date(startDate);
  while (current <= endDate) {
    const y = current.getUTCFullYear();
    const m = current.getUTCMonth();
    const d = current.getUTCDate();
    const shiftStart = new Date(Date.UTC(y, m, d, 6, 0, 0)); 
    const shiftEnd = new Date(shiftStart.getTime() + (18 * 60 * 60 * 1000)); 
    dailyIntervalConfigs.push({ interval: `${formatISO(shiftStart)}/${formatISO(shiftEnd)}` });
    current.setUTCDate(current.getUTCDate() + 1);
  }

  const buckets: Record<string, any> = {};
  const agentMap: Record<string, AgentPerformance> = {};
  const callerMap: Record<string, number> = {};
  const wrapUpMap: Record<string, number> = {};
  const branchMap: Record<string, {offered: number, answered: number, abandoned: number, slMet: number}> = {};
  const reasonBranchRaw: Record<string, Record<string, number>> = {};
  const customerConversations: CustomerConversation[] = [];

  for (const conf of dailyIntervalConfigs) {
    let pageNumber = 1;
    let hasMore = true;
    while (hasMore) {
      const targetUrl = `https://api.${activeRegion}/api/v2/analytics/conversations/details/query`;
      const res = await fetch(getProxiedUrl(targetUrl, creds.proxyUrl), { 
        method: 'POST', 
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' }, 
        body: JSON.stringify({ interval: conf.interval, paging: { pageSize: 100, pageNumber }, segmentFilters: [{ type: "and", predicates: [{ type: "dimension", dimension: "queueId", operator: "matches", value: queueId }] }] }) 
      });
      if (!res.ok) {
        if (res.status === 401) clearToken();
        throw new Error(`Analytics failed: ${res.status}`);
      }
      const data = await res.json();
      const conversations = data.conversations || [];
      
      conversations.forEach((conv: any) => {
        const startRaw = new Date(conv.conversationStart);
        const { hour, bizDayStr, intervalKey } = getBaghdadInfo(startRaw);
        
        if (hour >= 3 && hour < 9) return;

        if (!buckets[intervalKey]) {
          buckets[intervalKey] = { offered: 0, answered: 0, slMet: 0, abandoned: 0, mosSum: 0, mosCount: 0, hSum: 0, hCount: 0, agents: new Set() };
        }
        
        let branchName: string | null = null;
        let customerNumber: string = "Unknown";
        conv.participants?.forEach((p: any) => {
          if (p.purpose === 'customer' || p.purpose === 'external') {
            p.sessions?.forEach((s: any) => {
              if (s.mediaType === 'voice') {
                const rawRemote = s.ani || s.remote;
                if (rawRemote) customerNumber = rawRemote.replace(/^(tel:|sip:)/, '').split('@')[0];
                if (s.dnis) {
                  const b = DNIS_TO_BRANCH[normalizeDNIS(s.dnis.replace(/^(tel:|sip:)/, '').split('@')[0])];
                  if (b) branchName = b;
                }
              }
            });
          }
        });

        if (branchName && !branchMap[branchName]) {
          branchMap[branchName] = { offered: 0, answered: 0, abandoned: 0, slMet: 0 };
          reasonBranchRaw[branchName] = {};
        }

        buckets[intervalKey].offered += 1;
        if (branchName) branchMap[branchName].offered += 1;

        let convAnswered = false;
        let convSlMet = false;

        conv.participants?.forEach((p: any) => {
          p.sessions?.forEach((s: any) => {
            if (s.mediaType === 'voice') {
              s.mediaEndpointStats?.forEach((stat: any) => {
                const score = stat.mos || stat.minMos;
                if (score && score > 0) {
                  buckets[intervalKey].mosSum += score;
                  buckets[intervalKey].mosCount += 1;
                }
              });
            }

            if (p.purpose === 'customer' || p.purpose === 'external') {
              const rawRemote = s.ani || s.remote;
              if (rawRemote) {
                const clean = rawRemote.replace(/^(tel:|sip:)/, '').split('@')[0];
                callerMap[clean] = (callerMap[clean] || 0) + 1;
              }
            }

            if ((p.purpose === 'agent' || p.purpose === 'user') && p.userId) {
              if (!agentMap[p.userId]) agentMap[p.userId] = { userId: p.userId, name: 'Loading...', answered: 0, missed: 0, handleTimeMs: 0, firstActivity: null, lastActivity: null };
              const agentRec = agentMap[p.userId];
              
              let agentAnsweredThisConv = false;
              s.segments?.forEach((seg: any) => {
                const ss = new Date(seg.segmentStart), se = seg.segmentEnd ? new Date(seg.segmentEnd) : new Date();
                if (!agentRec.firstActivity || ss < agentRec.firstActivity) agentRec.firstActivity = ss;
                if (!agentRec.lastActivity || se > agentRec.lastActivity) agentRec.lastActivity = se;
                
                if (seg.wrapUpCode) { 
                  const wu = WRAP_UP_MAPPING[seg.wrapUpCode] || seg.wrapUpName || 'Uncoded'; 
                  wrapUpMap[wu] = (wrapUpMap[wu] || 0) + 1; 
                  if (branchName) reasonBranchRaw[branchName!][wu] = (reasonBranchRaw[branchName!][wu] || 0) + 1;
                }

                if (['interact', 'talk', 'hold', 'afterCallWork'].includes(seg.segmentType)) {
                  convAnswered = true;
                  agentAnsweredThisConv = true;
                  const dur = se.getTime() - ss.getTime();
                  buckets[intervalKey].hSum += dur;
                  agentRec.handleTimeMs += dur;
                  if (seg.segmentType === 'interact' && (ss.getTime() - new Date(conv.conversationStart).getTime() <= SL_THRESHOLD_MS)) convSlMet = true;
                }
              });
              
              if (agentAnsweredThisConv) agentRec.answered += 1;
              else if (s.segments?.some(seg => seg.segmentType === 'alert')) agentRec.missed += 1;
              if (s.mediaType === 'voice') buckets[intervalKey].agents.add(p.userId);
            }
          });
        });

        if (convAnswered) { 
          buckets[intervalKey].answered += 1; 
          buckets[intervalKey].hCount += 1; 
          if (convSlMet) buckets[intervalKey].slMet += 1; 
          if (branchName) {
             branchMap[branchName].answered += 1;
             if (convSlMet) branchMap[branchName].slMet += 1;
          }
        } else if (conv.participants?.some(p => p.purpose === 'acd')) {
          buckets[intervalKey].abandoned += 1;
          if (branchName) branchMap[branchName].abandoned += 1;
        }

        customerConversations.push({
          id: conv.conversationId,
          startTime: startRaw,
          ani: customerNumber,
          abandoned: !convAnswered,
          businessDay: bizDayStr
        });
      });
      if (conversations.length < 100) hasMore = false; else pageNumber++;
    }
  }

  const history = Object.keys(buckets).sort().map(k => ({
    timestamp: k, 
    offered: buckets[k].offered, 
    answered: buckets[k].answered, 
    abandoned: buckets[k].abandoned,
    slPercent: buckets[k].offered > 0 ? (buckets[k].slMet / buckets[k].offered) * 100 : null,
    mos: buckets[k].mosCount > 0 ? buckets[k].mosSum / buckets[k].mosCount : null,
    aht: buckets[k].hCount > 0 ? (buckets[k].hSum / 1000) / buckets[k].hCount : null,
    agentsCount: buckets[k].agents.size, 
    conversationsCount: buckets[k].offered
  }));

  const uids = Object.keys(agentMap);
  await fetchUserNames(creds, uids);
  const agents = uids.map(id => ({ ...agentMap[id], name: userCache[id] || 'Unknown Agent' }));
  
  const reasonBranchData: ReasonBranchData[] = [];
  Object.entries(reasonBranchRaw).forEach(([branch, reasons]) => {
    Object.entries(reasons).forEach(([reason, count]) => {
      reasonBranchData.push({ branch, reason, count });
    });
  });

  return { history, agents, topCallers: Object.entries(callerMap).map(([number, count]) => ({ number, count })).sort((a,b)=>b.count-a.count), wrapUpData: Object.entries(wrapUpMap).map(([name, count]) => ({ name, count })).sort((a,b)=>b.count-a.count), branchData: Object.entries(branchMap).map(([name, stats]) => ({ name, offered: stats.offered, answered: stats.answered, abandoned: stats.abandoned, slPercent: stats.offered > 0 ? (stats.slMet / stats.offered) * 100 : 0 })).sort((a,b)=>b.offered-a.offered), reasonBranchData, customerConversations };
};

export const fetchRecentInteractions = async (creds: GenesysCredentials, queueId: string, activeRegion: string, dateStr?: string, startTimeStr?: string, endTimeStr?: string): Promise<InteractionRecord[]> => {
  const { token } = await getAccessToken(creds);
  
  let interval: string;
  if (dateStr && startTimeStr && endTimeStr) {
    const createUTCDate = (d: string, t: string) => {
       const [year, month, day] = d.split('-').map(Number);
       const [hour, minute] = t.split(':').map(Number);
       return new Date(Date.UTC(year, month - 1, day, hour, minute) - (3 * 60 * 60 * 1000));
    };

    const startUTC = createUTCDate(dateStr, startTimeStr);
    const endUTC = createUTCDate(dateStr, endTimeStr);
    interval = `${startUTC.toISOString().split('.')[0]}Z/${endUTC.toISOString().split('.')[0]}Z`;
  } else {
    const now = new Date();
    const start = new Date(now.getTime() - 5 * 60 * 1000); 
    interval = `${start.toISOString().split('.')[0]}Z/${now.toISOString().split('.')[0]}Z`;
  }

  const targetUrl = `https://api.${activeRegion}/api/v2/analytics/conversations/details/query`;
  try {
    const res = await fetch(getProxiedUrl(targetUrl, creds.proxyUrl), { 
      method: 'POST', 
      headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' }, 
      body: JSON.stringify({ 
        interval: interval, 
        paging: { pageSize: 100, pageNumber: 1 },
        segmentFilters: [{ type: "and", predicates: [{ type: "dimension", dimension: "queueId", operator: "matches", value: queueId }] }] 
      }) 
    });
    if (!res.ok) {
      if (res.status === 401) clearToken();
      return [];
    }
    const data = await res.json();
    return (data.conversations || []).map((conv: any) => {
      const s = new Date(conv.conversationStart);
      const e = conv.conversationEnd ? new Date(conv.conversationEnd) : new Date();
      let direction = 'Inbound';
      conv.participants?.forEach((p: any) => {
        p.sessions?.forEach((sess: any) => {
          if (sess.direction) direction = sess.direction.charAt(0).toUpperCase() + sess.direction.slice(1);
        });
      });
      return {
        id: conv.conversationId,
        startTime: s,
        direction: direction,
        durationMs: e.getTime() - s.getTime()
      };
    }).sort((a: any, b: any) => b.startTime.getTime() - a.startTime.getTime());
  } catch (e) {
    return [];
  }
};

export const clearToken = () => { accessToken = null; tokenExpiry = 0; detectedRegion = null; };


import { Region } from './types';

export const GENESYS_ORG_DEFAULT = 'horizonscope-cx2';
export const GENESYS_REGION_DEFAULT = Region.UAE;
export const MOS_THRESHOLD_DEFAULT = 4.5;
export const POLLING_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes
export const QUEUE_NAME_DEFAULT = 'Super Chicken';

// Embedded credentials for horizonscope-cx2
export const DEFAULT_CLIENT_ID = '86811fc2-d29b-49bc-964a-4519c51cce06'; 
export const DEFAULT_CLIENT_SECRET = 'aFKakXuTWG3TmrlRCU6Tsf1pfUQ0ZZ8_iKteTXObrs0';

export interface ProxyOption {
  id: string;
  name: string;
  url: string;
  description: string;
  type: 'public' | 'enterprise' | 'direct';
}

/**
 * Detection logic for Preview/Local environments.
 * Serverless functions in /api/ only work when deployed to Vercel.
 */
const isLocalOrPreview = typeof window !== 'undefined' && 
  (window.location.hostname === 'localhost' || 
   window.location.hostname.includes('webcontainer') || 
   window.location.hostname.includes('stackblitz') ||
   window.location.hostname.includes('preview'));

export const PROXY_OPTIONS: ProxyOption[] = [
  { 
    id: 'internal-proxy',
    name: 'Secure Mawsool Gateway', 
    url: '/api/genesys?url=',
    description: 'Internal encrypted route for maximum reliability (Production).',
    type: 'enterprise'
  },
  { 
    id: 'corsproxy-io',
    name: 'Standard Route', 
    url: 'https://corsproxy.io/?',
    description: 'Direct community route for preview and testing.',
    type: 'public'
  }
];

// Automatically use the public proxy for Previews so you can see data immediately.
// Use the Secure Gateway for the actual deployed app to prevent "sudden" failures.
export const DEFAULT_PROXY = isLocalOrPreview ? PROXY_OPTIONS[1].url : PROXY_OPTIONS[0].url;

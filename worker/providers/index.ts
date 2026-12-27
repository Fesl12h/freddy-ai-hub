import type { Env } from '../env';
import type { ProviderId } from '../../shared/types';
import type { Provider } from './types';
import { gemini } from './gemini';
import { groq, openrouter } from './openai';
import { workersai } from './workersai';
export const PROVIDER_IDS: ProviderId[] = ['gemini', 'groq', 'openrouter', 'workersai'];
export const getProvider = (env: Env, id: ProviderId): Provider => ({ gemini, groq, openrouter, workersai })[id](env);

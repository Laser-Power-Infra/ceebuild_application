import { hrefOpensFor } from './menuAccess';
import { hiddenRules } from '@/lib/moduleVisibility';

/** `href` when this login can open it (role menu, capability, hidden modules), else null – for BlockNote fix links. */
export function fixHref(role: string | null | undefined, href: string): string | null {
  return hrefOpensFor(role, href, hiddenRules()) ? href : null;
}

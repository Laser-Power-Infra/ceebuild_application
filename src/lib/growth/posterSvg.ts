// Growth posters made by Claude (03-12-2026 r4): the company does not want an OpenAI key, and Claude
// cannot output raster images, so Claude writes each poster option as a self-contained SVG (layout +
// text only). The server sanitises it (no script, no event handlers, no external references), embeds
// the real "our work" photo as a data URI, checks the text with the social compliance check and stores
// it in S3; the browser turns the chosen SVG into a PNG (canvas) for posting.
// Pure module: no server imports, no network – the Messages API call is passed in (tests mock it).

export const POSTER_BRAND = 'Ceebuild Company (P) Ltd.';
/** The only href the model may use: the server replaces it with the S3 photo (data URI). */
export const PHOTO_PLACEHOLDER = 'PHOTO';
export const POSTER_PROVIDERS = ['CLAUDE', 'OPENAI'] as const;
export type PosterProvider = (typeof POSTER_PROVIDERS)[number];

export interface PosterDims {
  w: number;
  h: number;
  shape: 'square' | 'portrait' | 'landscape';
}

/** growth_settings.poster_size ("1024x1024", "1024x1536", "1536x1024", "portrait" …) -> poster canvas. */
export function posterDims(size: string): PosterDims {
  const t = size.trim().toLowerCase();
  const m = t.match(/^(\d+)\s*x\s*(\d+)$/);
  const shape: PosterDims['shape'] = m ? (Number(m[1]) > Number(m[2]) ? 'landscape' : Number(m[1]) < Number(m[2]) ? 'portrait' : 'square') : t === 'portrait' || t === 'landscape' ? t : 'square';
  if (shape === 'portrait') return { w: 1080, h: 1350, shape };
  if (shape === 'landscape') return { w: 1200, h: 675, shape };
  return { w: 1080, h: 1080, shape };
}

export interface ClaudePosterSettings {
  model: string;
  maxTokens: number;
  usdPerMTokIn: number;
  usdPerMTokOut: number;
  usdInr: number;
}

export interface PosterBrand {
  tagline: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  primaryColor: string;
  textColor: string;
}

export interface ClaudePosterRequest {
  provider: 'CLAUDE';
  model: string;
  maxTokens: number;
  options: number;
  dims: PosterDims;
  system: string;
  prompt: string;
  /** Rough token sizes used for the estimate (the actual cost comes from the API usage). */
  estInputTokens: number;
  estOutputTokens: number;
}

const HEX = /^#[0-9a-f]{3,8}$/i;

/** Builds the Messages API request (no call). The brand is fixed to POSTER_BRAND; no client names. */
export function buildClaudePosterRequest(
  b: { purpose: 'OUR_WORK' | 'GENERIC'; brief: string; options: number; hasPhoto: boolean },
  brand: PosterBrand,
  size: string,
  s: ClaudePosterSettings,
): ClaudePosterRequest {
  const n = Math.min(3, Math.max(1, Math.round(b.options || 2)));
  const dims = posterDims(size);
  const primary = HEX.test(brand.primaryColor.trim()) ? brand.primaryColor.trim() : '#0f3d7a';
  const text = HEX.test(brand.textColor.trim()) ? brand.textColor.trim() : '#ffffff';
  const contact = [brand.phone, brand.email, brand.website].map((x) => (x ?? '').trim()).filter(Boolean);
  const system = [
    `You design social media posters for ${POSTER_BRAND}, a steel fabrication and hot-dip galvanising company (structures for power utilities).`,
    'You answer with a JSON array of SVG strings only – no prose, no markdown fences.',
    'Rules for every SVG:',
    `- Root element <svg xmlns="http://www.w3.org/2000/svg" width="${dims.w}" height="${dims.h}" viewBox="0 0 ${dims.w} ${dims.h}">, fully self-contained.`,
    '- No <script>, no event attributes, no <foreignObject>, no animation, no external URLs, fonts, images or CSS @import, no <style> element or classes (presentation attributes only). Use font-family "Helvetica, Arial, sans-serif".',
    '- Draw with shapes, gradients and text only (simple geometric / industrial motifs: lattice towers, beams, bolts, galvanised zinc sheen).',
    `- Text: one headline, 2 to 4 short supporting lines, one call to action. Write the company name exactly "${POSTER_BRAND}" in a single <text> element (never another company name, never any client / customer name, no drawing numbers, no vehicle numbers, no prices).`,
    `- Brand colours: primary ${primary}, text on primary ${text}.${brand.tagline ? ` Tagline: "${brand.tagline.trim()}".` : ''}${contact.length ? ` Contact line: "${contact.join('  |  ')}".` : ' No contact details (none given).'}`,
    '- Keep every text inside the canvas with at least 48 px margin; minimum font size 28 px.',
    b.hasPhoto
      ? `- A real factory / dispatch photograph is supplied. Place it exactly once as <image href="${PHOTO_PLACEHOLDER}" x=".." y=".." width=".." height=".." preserveAspectRatio="xMidYMid slice"/> (the server puts the photo there). Do not draw or invent any structure, product, person or vehicle on top of it; overlays only for legibility (semi-transparent bands).`
      : '- No photographs (no <image> element).',
    `- Each option must be a clearly different layout. Return exactly ${n} SVG strings.`,
  ].join('\n');
  const prompt = `${b.purpose === 'OUR_WORK' ? 'Poster showing our own completed work (the supplied photo).' : 'Generic brand poster.'}\nBrief: ${b.brief.trim().slice(0, 1500)}`;
  const estInputTokens = 900 + Math.ceil(prompt.length / 3) + (b.hasPhoto ? 1600 : 0);
  const estOutputTokens = Math.min(s.maxTokens, n * 3500);
  return { provider: 'CLAUDE', model: s.model, maxTokens: s.maxTokens, options: n, dims, system, prompt, estInputTokens, estOutputTokens };
}

/** Rs for a token count at the settings' USD per million tokens. */
export function claudeCostRs(inputTokens: number, outputTokens: number, s: Pick<ClaudePosterSettings, 'usdPerMTokIn' | 'usdPerMTokOut' | 'usdInr'>): number {
  const usd = (inputTokens * s.usdPerMTokIn + outputTokens * s.usdPerMTokOut) / 1e6;
  return Math.round(usd * s.usdInr * 100) / 100;
}

/** Estimate before the call (the worst case: max output of the options). */
export const claudeEstimateRs = (r: Pick<ClaudePosterRequest, 'estInputTokens' | 'estOutputTokens'>, s: Pick<ClaudePosterSettings, 'usdPerMTokIn' | 'usdPerMTokOut' | 'usdInr'>) => claudeCostRs(r.estInputTokens, r.estOutputTokens, s);

/** The SVG strings of the model's answer (JSON array; falls back to every <svg>…</svg> in the text). */
export function parsePosterSvgs(text: string): string[] {
  const t = text.trim().replace(/^```[a-z]*\s*/i, '').replace(/```\s*$/, '');
  const a = t.indexOf('[');
  const z = t.lastIndexOf(']');
  if (a >= 0 && z > a) {
    try {
      const arr = JSON.parse(t.slice(a, z + 1)) as unknown;
      if (Array.isArray(arr)) {
        const out = arr.map((x) => (typeof x === 'string' ? x : x && typeof x === 'object' && typeof (x as { svg?: unknown }).svg === 'string' ? (x as { svg: string }).svg : '')).filter((x) => /<svg[\s>]/i.test(x));
        if (out.length) return out;
      }
    } catch {
      /* fall through */
    }
  }
  return t.match(/<svg[\s>][\s\S]*?<\/svg>/gi) ?? [];
}

const DANGEROUS = ['script', 'foreignObject', 'iframe', 'object', 'embed', 'audio', 'video', 'canvas', 'animate', 'animateMotion', 'animateTransform', 'set', 'handler', 'listener', 'style'];

/**
 * Sanitises a model-written SVG: only the first <svg>…</svg>; removes comments, doctype / entities,
 * processing instructions, script / foreignObject / animation / <style> elements, every on* attribute,
 * every href except "#id" and the photo placeholder, every url(…) except url(#id), and "javascript:".
 * Forces width / height / viewBox to the poster size. null = no SVG in the text.
 */
export function sanitizeSvg(raw: string, dims: Pick<PosterDims, 'w' | 'h'>): string | null {
  let s = raw;
  const start = s.search(/<svg[\s>]/i);
  const end = s.toLowerCase().lastIndexOf('</svg>');
  if (start < 0 || end < start) return null;
  s = s.slice(start, end + 6);
  s = s.replace(/<!--[\s\S]*?-->/g, '').replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '').replace(/<![A-Z][^>]*>/gi, '').replace(/<\?[\s\S]*?\?>/g, '');
  for (const tag of DANGEROUS) {
    s = s.replace(new RegExp(`<${tag}\\b[^>]*\\/>`, 'gi'), '');
    s = s.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, 'gi'), '');
    s = s.replace(new RegExp(`<\\/?${tag}\\b[^>]*>`, 'gi'), '');
  }
  s = s.replace(/\son[a-z0-9_-]*\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  s = s.replace(/\s(?:xlink:)?href\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, (_m, v: string) => {
    const val = v.replace(/^["']|["']$/g, '').trim();
    return /^#[\w-]+$/.test(val) || val === PHOTO_PLACEHOLDER ? ` href="${val}"` : '';
  });
  s = s.replace(/url\(\s*(['"]?)\s*(?!#)[^)]*\)/gi, 'none');
  s = s.replace(/@import[^;]*;?/gi, '').replace(/javascript\s*:/gi, '').replace(/data\s*:\s*text\/html/gi, '');
  // Root element: our namespace, size and viewBox.
  s = s.replace(/^<svg\b[^>]*>/i, (root) => {
    let r = root.replace(/\s(width|height|xmlns|viewBox)\s*=\s*("[^"]*"|'[^']*')/gi, '');
    r = r.replace(/^<svg/i, `<svg xmlns="http://www.w3.org/2000/svg" width="${dims.w}" height="${dims.h}" viewBox="0 0 ${dims.w} ${dims.h}"`);
    return r;
  });
  return s;
}

const decode = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_m, d: string) => String.fromCharCode(Number(d))).replace(/&amp;/g, '&');

/** Visible text of an SVG (each <text> element on its own line) – for the compliance check. */
export function svgText(svg: string): string {
  const out: string[] = [];
  for (const m of svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/gi)) {
    const t = decode(m[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    if (t) out.push(t);
  }
  return out.join('\n');
}

/**
 * Puts the photo (data URI) into the placeholder <image>; when the model left no placeholder, the photo
 * goes in as the full background. Without a photo any placeholder image is removed.
 */
export function embedPhoto(svg: string, photo: { contentType: string; base64: string } | null, dims: Pick<PosterDims, 'w' | 'h'>): string {
  if (!photo) return svg.replace(new RegExp(`<image\\b[^>]*href="${PHOTO_PLACEHOLDER}"[^>]*\\/?>(\\s*<\\/image>)?`, 'gi'), '');
  const uri = `data:${photo.contentType};base64,${photo.base64}`;
  if (svg.includes(`href="${PHOTO_PLACEHOLDER}"`)) return svg.split(`href="${PHOTO_PLACEHOLDER}"`).join(`href="${uri}"`);
  return svg.replace(/^(<svg\b[^>]*>)/i, `$1<image href="${uri}" x="0" y="0" width="${dims.w}" height="${dims.h}" preserveAspectRatio="xMidYMid slice"/>`);
}

/** Minimal Messages API shape (the Anthropic SDK's messages.create; tests pass a mock). */
export type PosterMessagesCreate = (params: {
  model: string;
  max_tokens: number;
  system: string;
  messages: { role: 'user'; content: ({ type: 'text'; text: string } | { type: 'image'; source: { type: 'base64'; media_type: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'; data: string } })[] }[];
}) => Promise<{ content: { type: string; text?: string }[]; usage?: { input_tokens?: number; output_tokens?: number } | null; model?: string; stop_reason?: string | null }>;

export interface ClaudePosterResult {
  svgs: string[];
  inputTokens: number;
  outputTokens: number;
  model: string;
  stopReason: string | null;
}

/** One Messages API call for all options. The photo (if any) is shown to the model for layout / wording. */
export async function generateClaudePosters(create: PosterMessagesCreate, r: ClaudePosterRequest, photo: { contentType: string; base64: string } | null): Promise<ClaudePosterResult> {
  const img = photo && /^image\/(png|jpeg|gif|webp)$/.test(photo.contentType) ? [{ type: 'image' as const, source: { type: 'base64' as const, media_type: photo.contentType as 'image/png', data: photo.base64 } }] : [];
  const res = await create({ model: r.model, max_tokens: r.maxTokens, system: r.system, messages: [{ role: 'user', content: [...img, { type: 'text', text: r.prompt }] }] });
  const text = res.content.filter((c) => c.type === 'text').map((c) => c.text ?? '').join('');
  return { svgs: parsePosterSvgs(text).slice(0, r.options), inputTokens: res.usage?.input_tokens ?? 0, outputTokens: res.usage?.output_tokens ?? 0, model: res.model ?? r.model, stopReason: res.stop_reason ?? null };
}

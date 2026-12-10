import { NextResponse } from 'next/server';
import { requireUser, EDITOR_ROLES } from '@/lib/auth/server';
import { getGroqApiKey, groqChat } from '@/lib/groqHelper';

const GROQ_MODELS = [
  'groq/compound',
  'groq/compound-mini',
  'qwen/qwen3.8-27b',
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
  'llama-3.1-8b-instant',
];

function extractStructuralOptionsFromAiText(text: string) {
  const options: any[] = [];
  if (!text || typeof text !== 'string') return options;

  // 1. Try parsing JSON directly or within markdown ```json ... ``` blocks
  try {
    let cleanJsonText = text.trim();
    const jsonBlockMatch = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
    if (jsonBlockMatch) {
      cleanJsonText = jsonBlockMatch[1].trim();
    }

    const parsed = JSON.parse(cleanJsonText);
    const rawList = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed.options)
      ? parsed.options
      : [];

    for (const item of rawList) {
      if (item && (item.sectionCode || item['Section Code'] || item.code)) {
        const secCode = (
          item.sectionCode ||
          item['Section Code'] ||
          item.code ||
          ''
        )
          .toString()
          .trim();
        const secWt = (
          item.sectionalWtKgMtr ||
          item['Sectional Wt. (Kg/Mtr.)'] ||
          item.sectionalWt ||
          item.wt ||
          ''
        )
          .toString()
          .trim();
        const len = (
          item.lengthMtr ||
          item['Length (Mtr.)'] ||
          item.length ||
          ''
        )
          .toString()
          .trim();
        const numSecWt = parseFloat(secWt) || 0;
        const numLen = parseFloat(len) || 0;
        const unitWt = (
          item.unitWtKg ||
          item.unitWt ||
          (numSecWt * numLen).toFixed(2)
        )
          .toString()
          .trim();

        if (secCode) {
          options.push({
            sectionCode: secCode,
            sectionalWtKgMtr: secWt,
            lengthMtr: len,
            unitWtKg: unitWt,
          });
        }
      }
    }
    if (options.length > 0) return options;
  } catch (e) {
    // Continue to table parser if JSON parse fails
  }

  // 2. Try parsing Markdown Table lines
  const lines = text.split('\n');
  for (const line of lines) {
    if (
      line.includes('|') &&
      !line.includes('---') &&
      !line.toLowerCase().includes('section code')
    ) {
      const parts = line
        .split('|')
        .map((p) => p.trim())
        .filter((p) => p.length > 0);
      if (parts.length >= 3) {
        const secCode = parts[0];
        const secWt = parts[1];
        const len = parts[2];
        const numSecWt = parseFloat(secWt) || 0;
        const numLen = parseFloat(len) || 0;
        const unitWt = (numSecWt * numLen).toFixed(2);

        if (secCode && !secCode.toLowerCase().includes('section')) {
          options.push({
            sectionCode: secCode,
            sectionalWtKgMtr: secWt,
            lengthMtr: len,
            unitWtKg: unitWt,
          });
        }
      }
    }
  }

  return options;
}

export async function POST(req: Request) {
  const auth = await requireUser(EDITOR_ROLES);
  if (auth.error) return auth.error;

  let rawDescription = '';
  try {
    const body = await req.json();
    const { itemNameParty } = body;

    if (!itemNameParty || !itemNameParty.trim()) {
      return NextResponse.json(
        { error: 'Item Description is required' },
        { status: 400 }
      );
    }

    rawDescription = itemNameParty.trim();
    const apiKey = getGroqApiKey();

    if (!apiKey) {
      return NextResponse.json(
        { error: 'Groq API Key is missing. Ask the administrator to set GROQ_API_KEY in the server .env file.' },
        { status: 400 }
      );
    }

    const systemPrompt = `Act as an Expert Indian Substation Structural Engineer and Draftsman familiar with standard REC, PFC, and State Utility structural drawings (11kV/33kV DP structures, AIS/GIS gantries).

For every "Item Description" I provide:
1. Identify primary structural members commonly used in Indian utility designs (MUST evaluate and include MS Flat / ISF alongside ISA angles, ISMC channels, etc.).
2. For each applicable member, calculate the Sectional Weight strictly as per IS 808.
3. Assume standard REC/utility cut lengths.
4. Output multiple valid standard options in a clean table containing EXACTLY these three columns:
   - Section Code
   - Sectional Wt. (Kg/Mtr.)
   - Length (Mtr.)

Rules:
- Output ONLY the requested 3 columns in Markdown table format.
- Do NOT break down into sub-components, cleats, or plates (Single main line item per row option).
- Format Section Code strictly as [PROFILE].[DIMENSIONS] (e.g., FL.50X8, AN.50X50X6, CH.75X40). Do NOT append sectional weights or cut lengths inside the Section Code string itself to prevent decimal parsing errors.
- Always include at least one MS Flat (FL) option for clamps, brackets, tie pieces, cable supports, pipe supports, and earthing components.
- Keep Sectional Weight (e.g., 3.14) and Length (e.g., 0.687) strictly isolated inside their respective table columns so they align directly with system UI input fields.
- Provide all standard and alternative structural section options commonly used for the given description.`;

    const promptMessages = [
      { role: 'system', content: systemPrompt },
      { role: 'assistant', content: 'Master Prompt Activated. Please provide your first Item Description.' },
      { role: 'user', content: rawDescription },
    ];

    const r = await groqChat({ purpose: 'groq_structural', models: GROQ_MODELS, messages: promptMessages as { role: 'system' | 'user' | 'assistant'; content: string }[], temperature: 0.1, browserAgent: true });
    if (!r.ok && r.invalidKey) {
      console.error('GROQ API key invalid or expired');
      return NextResponse.json(
        {
          error:
            'Your Groq API Key is invalid or expired. Please generate a new free API key at https://console.groq.com/keys and ask the administrator to update GROQ_API_KEY in the server .env file.',
        },
        { status: 502 } // AI key rejected: not 401 – a 401 logs the user out (fetch guard on the dashboard)
      );
    }
    if (!r.ok) {
      return NextResponse.json(
        {
          error: `Groq AI Call Failed. ${r.error}`,
        },
        { status: 500 }
      );
    }
    const aiResponseText = r.text;

    const options = extractStructuralOptionsFromAiText(aiResponseText);

    return NextResponse.json({
      itemNameParty: rawDescription,
      rawAiText: aiResponseText,
      options: options,
    });
  } catch (error: any) {
    console.error('Error in AI Structural calculation API:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to execute Groq AI calculation' },
      { status: 500 }
    );
  }
}

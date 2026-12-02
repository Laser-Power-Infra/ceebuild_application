import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getGroqApiKey, groqChat } from '@/lib/groqHelper';
import { requireUser, auditUser, EDITOR_ROLES } from '@/lib/auth/server';

export async function POST(req: Request) {
  const auth = await requireUser(EDITOR_ROLES);
  if (auth.error) return auth.error;
  const user = auth.user;

  try {
    const body = await req.json();
    const { itemNameParty, typeOfItem, selectedCategory, saveToKnowledge, userReason } = body;

    if (!itemNameParty || !selectedCategory) {
      return NextResponse.json({ error: 'Missing itemNameParty or selectedCategory' }, { status: 400 });
    }

    // If saving user feedback/reasoning to AI Knowledge base in PostgreSQL
    if (saveToKnowledge) {
      const ruleValue = JSON.stringify({
        itemNameParty: itemNameParty.trim(),
        typeOfItem: (typeOfItem || 'NONE').trim(),
        ourItemName: selectedCategory.trim(),
        reason: (userReason || 'Manual user override classification').trim(),
      });

      const newRule = await prisma.masterValue.create({
        data: {
          type: 'AI_LEARNING_RULE',
          value: ruleValue,
          isActive: true,
        },
      });

      await prisma.editLog.create({
        data: {
          tableName: 'master-values',
          recordId: newRule.id,
          fieldName: 'TEACH_AI_RULE',
          oldValue: null,
          newValue: `Taught AI Rule for "${itemNameParty}": ${selectedCategory} (Reason: ${userReason || 'N/A'})`,
          ...auditUser(user),
        },
      });

      return NextResponse.json({
        success: true,
        message: 'Saved to AI Knowledge Base. AI will use this rule for future categorizations!',
        ruleId: newRule.id,
      });
    }

    // Otherwise generate auto-reasoning using Groq AI
    const apiKey = getGroqApiKey();

    if (!apiKey) {
      return NextResponse.json(
        { error: 'Groq API Key is missing. Ask the administrator to set GROQ_API_KEY in the server .env file.' },
        { status: 400 }
      );
    }

    const systemPrompt = `You are an expert data classification AI for an electrical and infrastructure company.
Your task is to provide a brief, 1-2 sentence factual explanation of why the given raw item description falls under the category "${selectedCategory}".

CRITICAL INSTRUCTIONS:
1. Base your explanation strictly and only on the factual text provided in the raw description.
2. DO NOT HALLUCINATE any dimensions, specifications, materials, or details not stated in the item description.
3. If the item is categorized as "OTHERS", explain what specific electrical/infrastructure hardware or fitting it represents based on the text.
4. Keep the explanation under 40 words, objective, and professional.`;

    const userPrompt = `Item Description: "${itemNameParty}"
Type of Item: "${typeOfItem || 'N/A'}"
Assigned Category: "${selectedCategory}"

Explain the categorization reason concisely:`;

    const candidateModels = [
      'groq/compound',
      'groq/compound-mini',
      'qwen/qwen3.8-27b',
      'openai/gpt-oss-120b',
      'openai/gpt-oss-20b',
      'llama-3.1-8b-instant',
    ];

    const r = await groqChat({
      purpose: 'groq_explain',
      models: candidateModels,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0.1,
      maxTokens: 150,
      browserAgent: true,
      stopOnAuthError: false,
    });

    if (!r.ok) {
      return NextResponse.json(
        { error: `Groq AI API error: ${r.error || 'Failed to reach Groq API'}` },
        { status: 500 }
      );
    }

    const reasoning = r.text.trim() || 'Categorized based on raw item text.';

    return NextResponse.json({ reasoning });
  } catch (error: any) {
    console.error('Error in /api/ai/explain:', error);
    return NextResponse.json({ error: error.message || 'Internal server error' }, { status: 500 });
  }
}

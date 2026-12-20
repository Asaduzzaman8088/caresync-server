import { getCollection } from '../../config/db';
import { env } from '../../config/env';
import { getGemini } from '../../config/gemini';
import { COLLECTIONS } from '../../config/indexes';
import type { DepartmentDoc } from '../../types/domain';
import { ApiError } from '../../utils/ApiError';
import { aiAnalysisSchema, type AiAnalysis, type SymptomCheckerInput } from './ai.validation';

export interface AiDepartmentSuggestion {
  id: string;
  name: string;
  slug: string;
}

export interface SymptomAnalysisResult extends AiAnalysis {
  recommendedDepartments: AiDepartmentSuggestion[];
  disclaimer: string;
}

const DISCLAIMER =
  'This is general health information, not a medical diagnosis. Always consult a qualified doctor for medical advice. Seek emergency care immediately for severe, sudden, or worsening symptoms.';

const SYSTEM_INSTRUCTION = `You are CareSync's informational symptom triage assistant.
Rules:
- You are NOT a doctor and must never provide a definitive diagnosis or prescribe medication.
- Give cautious, general educational possibilities only.
- Choose urgency from exactly: "Emergency", "Urgent", "Routine", "Self-care".
- If red-flag symptoms are present (e.g. chest pain, difficulty breathing, stroke signs, severe bleeding, loss of consciousness, suicidal thoughts), set urgency to "Emergency" and tell the user to seek emergency care now.
- Recommend specialties from the provided list when possible.
- Keep language plain, calm, and concise.
- Respond with valid JSON only, matching exactly these keys:
  summary (string), possibleConditions (string[]), urgency (string), recommendedSpecialties (string[]), selfCareTips (string[]), redFlags (string[]).`;

function parseJsonObject(raw: string): unknown {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error('AI response did not contain JSON');
  }
}

function matchDepartments(
  specialties: string[],
  departments: DepartmentDoc[],
): AiDepartmentSuggestion[] {
  const matches: AiDepartmentSuggestion[] = [];
  const seen = new Set<string>();

  for (const specialty of specialties) {
    const normalized = specialty.trim().toLowerCase();
    if (!normalized) continue;
    const department = departments.find((doc) => {
      const name = doc.name.toLowerCase();
      const slug = doc.slug.toLowerCase();
      return (
        name === normalized ||
        slug === normalized ||
        name.includes(normalized) ||
        normalized.includes(name) ||
        slug.includes(normalized) ||
        normalized.includes(slug)
      );
    });
    if (department && !seen.has(department._id!.toHexString())) {
      seen.add(department._id!.toHexString());
      matches.push({
        id: department._id!.toHexString(),
        name: department.name,
        slug: department.slug,
      });
    }
  }

  return matches;
}

export async function analyzeSymptoms(
  input: SymptomCheckerInput,
): Promise<SymptomAnalysisResult> {
  const ai = getGemini();
  const departments = await getCollection<DepartmentDoc>(COLLECTIONS.departments)
    .find({ isActive: true }, { projection: { name: 1, slug: 1 } })
    .sort({ name: 1 })
    .toArray();

  const specialtyList = departments.map((department) => department.name).join(', ');
  const historyLines = (input.history ?? []).map(
    (entry) => `- ${entry.role === 'user' ? 'Patient' : 'Assistant'}: ${entry.content}`,
  );
  const prompt = [
    'Patient details:',
    `- Age: ${input.age ?? 'not provided'}`,
    `- Gender: ${input.gender ?? 'not provided'}`,
    `- Symptom duration: ${input.duration?.trim() || 'not provided'}`,
    `- Reported symptoms: ${input.symptoms}`,
    `- Additional context: ${input.additionalContext?.trim() || 'none'}`,
    ...(historyLines.length
      ? ['', 'Earlier conversation context (follow-up question):', ...historyLines]
      : []),
    '',
    `Available specialties: ${specialtyList || 'General Medicine, Internal Medicine, Pediatrics, Cardiology, Dermatology'}`,
    '',
    'Return the JSON triage analysis now.',
  ].join('\n');

  let rawText = '';
  try {
    const response = await ai.models.generateContent({
      model: env.geminiModel,
      contents: prompt,
      config: {
        systemInstruction: SYSTEM_INSTRUCTION,
        temperature: 0.2,
        responseMimeType: 'application/json',
      },
    });
    rawText = response.text ?? '';
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(
      502,
      'AI_UNAVAILABLE',
      'The AI assistant is temporarily unavailable. Please try again later.',
    );
  }

  let parsed: unknown;
  try {
    parsed = parseJsonObject(rawText);
  } catch {
    throw new ApiError(
      502,
      'AI_RESPONSE_INVALID',
      'The AI assistant returned an unreadable response. Please try again.',
    );
  }

  const validated = aiAnalysisSchema.safeParse(parsed);
  if (!validated.success) {
    throw new ApiError(
      502,
      'AI_RESPONSE_INVALID',
      'The AI assistant returned an invalid response. Please try again.',
    );
  }

  return {
    ...validated.data,
    recommendedDepartments: matchDepartments(
      validated.data.recommendedSpecialties,
      departments,
    ),
    disclaimer: DISCLAIMER,
  };
}

import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { createApp } from '../src/app';
import {
  authHeader,
  createAdmin,
  registerUser,
  seedCatalog,
  type TestUser,
} from './helpers';

const mocks = vi.hoisted(() => ({
  generateContent: vi.fn(),
}));

vi.mock('../src/config/gemini', () => ({
  getGemini: () => ({ models: { generateContent: mocks.generateContent } }),
  isGeminiConfigured: () => true,
}));

describe('AI symptom checker', () => {
  let app: Express;
  let admin: TestUser;
  let patient: TestUser;

  beforeEach(async () => {
    app = createApp();
    mocks.generateContent.mockReset();
    admin = await createAdmin(app);
    await seedCatalog(app, admin);
    patient = await registerUser(app);
  });

  it('returns a validated triage analysis and maps recommended specialties to departments', async () => {
    mocks.generateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        summary: 'Symptoms may be related to a heart rhythm issue.',
        possibleConditions: ['Arrhythmia', 'Anxiety'],
        urgency: 'Urgent',
        recommendedSpecialties: ['Cardiology'],
        selfCareTips: ['Rest and avoid strenuous activity.'],
        redFlags: ['Chest pain', 'Fainting'],
      }),
    });

    const response = await request(app)
      .post('/api/ai/symptom-checker')
      .set(authHeader(patient))
      .send({
        symptoms: 'Occasional palpitations and dizziness when standing up.',
        age: 34,
        gender: 'Female',
        duration: '2 days',
      });

    expect(response.status).toBe(200);
    const result = response.body.data.result;
    expect(result.urgency).toBe('Urgent');
    expect(result.recommendedSpecialties).toContain('Cardiology');
    expect(result.recommendedDepartments).toHaveLength(1);
    expect(result.recommendedDepartments[0].slug).toBe('cardiology');
    expect(result.disclaimer).toContain('not a medical diagnosis');
    expect(mocks.generateContent).toHaveBeenCalledTimes(1);
  });

  it('rejects unreadable AI responses with a 502 error', async () => {
    mocks.generateContent.mockResolvedValueOnce({ text: 'Not valid JSON at all' });

    const response = await request(app)
      .post('/api/ai/symptom-checker')
      .set(authHeader(patient))
      .send({ symptoms: 'Persistent cough and mild fever for four days.' });

    expect(response.status).toBe(502);
    expect(response.body.error.code).toBe('AI_RESPONSE_INVALID');
  });

  it('validates the request body and requires authentication', async () => {
    const unauthorized = await request(app)
      .post('/api/ai/symptom-checker')
      .send({ symptoms: 'Persistent cough and mild fever for four days.' });
    expect(unauthorized.status).toBe(401);

    const invalid = await request(app)
      .post('/api/ai/symptom-checker')
      .set(authHeader(patient))
      .send({ symptoms: 'short' });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe('VALIDATION_ERROR');
    expect(mocks.generateContent).not.toHaveBeenCalled();
  });

  it('allows a short chat follow-up when conversation context is supplied', async () => {
    const initial = await request(app).post('/api/ai/chat').set(authHeader(patient)).send({ symptoms: 'Why?' });
    expect(initial.status).toBe(400);
    mocks.generateContent.mockResolvedValueOnce({ text: JSON.stringify({
      summary: 'A medical professional can evaluate your symptoms and medical history.',
      urgency: 'Routine',
    }) });
    const reply = await request(app).post('/api/ai/chat').set(authHeader(patient)).send({
      symptoms: 'Why?',
      history: [{ role: 'assistant', content: 'Consider discussing these symptoms with a clinician.' }],
    });
    expect(reply.status).toBe(200);
    expect(mocks.generateContent).toHaveBeenCalledWith(expect.objectContaining({
      contents: expect.stringContaining('Earlier conversation context'),
    }));
  });
});

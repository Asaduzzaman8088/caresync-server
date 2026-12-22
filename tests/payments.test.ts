import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { createApp } from '../src/app';
import {
  authHeader,
  createAdmin,
  createApprovedDoctor,
  createSlot,
  futureDate,
  registerUser,
  seedCatalog,
  type TestCatalog,
  type TestDoctor,
  type TestUser,
} from './helpers';

const mocks = vi.hoisted(() => {
  let sessionCounter = 0;
  const createSession = vi.fn(async () => {
    sessionCounter += 1;
    return {
      id: `cs_test_${sessionCounter}`,
      url: `https://checkout.stripe.test/session/${sessionCounter}`,
    };
  });
  const sessionsRetrieve = vi.fn(async (id: string): Promise<Record<string, unknown>> => ({
    id,
    status: 'open',
    url: `https://checkout.stripe.test/session/${id.replace('cs_test_', '')}`,
  }));
  const refundsCreate = vi.fn(async () => ({ id: 're_test_1' }));
  const constructEvent = vi.fn();
  const chargesRetrieve = vi.fn(async () => ({ receipt_url: 'https://receipt.test/1' }));
  const stripe = {
    checkout: { sessions: { create: createSession, retrieve: sessionsRetrieve } },
    refunds: { create: refundsCreate },
    webhooks: { constructEvent },
    charges: { retrieve: chargesRetrieve },
  };
  return { stripe, createSession, sessionsRetrieve, refundsCreate, constructEvent };
});

vi.mock('../src/config/stripe', () => ({
  getStripe: () => mocks.stripe,
  isStripeConfigured: () => true,
}));

vi.mock('../src/utils/stripeCheckout', () => ({
  createConsultationCheckoutSession: mocks.createSession,
}));

function webhookEvent(event: Record<string, unknown>) {
  return request(app)
    .post('/api/payments/webhook')
    .set('stripe-signature', 'test_signature')
    .set('Content-Type', 'application/json')
    .send(JSON.stringify({ id: event.id }));
}

let app: Express;
let admin: TestUser;
let catalog: TestCatalog;
let doctor: TestDoctor;

async function bookSlot(
  patient: TestUser,
  slotId: string,
): Promise<{ id: string; transactionId: string; status: string; paymentStatus: string }> {
  const response = await request(app)
    .post('/api/appointments')
    .set(authHeader(patient))
    .send({
      slotId,
      symptoms: 'Persistent chest tightness during light exercise.',
      medicalHistory: 'No previous surgeries.',
    });
  if (response.status !== 201) {
    throw new Error(`bookSlot failed (${response.status}): ${JSON.stringify(response.body)}`);
  }
  return response.body.data.appointment;
}

function paidCheckoutEvent(params: {
  eventId: string;
  appointmentId: string;
  paymentIntentId: string;
  sessionId: string;
}): Record<string, unknown> {
  return {
    id: params.eventId,
    type: 'checkout.session.completed',
    data: {
      object: {
        id: params.sessionId,
        payment_status: 'paid',
        payment_intent: params.paymentIntentId,
        payment_method_types: ['card'],
        metadata: { appointmentId: params.appointmentId },
        client_reference_id: params.appointmentId,
      },
    },
  };
}

describe('Payments API', () => {
  beforeEach(async () => {
    app = createApp();
    mocks.constructEvent.mockReset();
    mocks.refundsCreate.mockClear();
    mocks.sessionsRetrieve.mockClear();
    mocks.createSession.mockClear();
    admin = await createAdmin(app);
    catalog = await seedCatalog(app, admin);
    doctor = await createApprovedDoctor(app, admin, catalog, { consultationFee: 5000 });
  });

  it('creates a pending appointment with checkout and settles it idempotently via webhook', async () => {
    const slot = await createSlot(app, doctor, catalog, {
      date: futureDate(3),
      startTime: '10:00',
      consultationFee: 5000,
    });
    const patient = await registerUser(app);
    const otherPatient = await registerUser(app);

    const booking = await request(app)
      .post('/api/appointments')
      .set(authHeader(patient))
      .send({
        slotId: slot.id,
        symptoms: 'Persistent chest tightness during light exercise.',
      });
    expect(booking.status).toBe(201);
    expect(booking.body.data.checkoutUrl).toContain('https://checkout.stripe.test/');
    const appointment = booking.body.data.appointment as {
      id: string;
      transactionId: string;
      status: string;
      paymentStatus: string;
    };
    expect(appointment.status).toBe('Pending');
    expect(appointment.paymentStatus).toBe('Pending');
    expect(typeof appointment.transactionId).toBe('string');

    const competing = await request(app)
      .post('/api/appointments')
      .set(authHeader(otherPatient))
      .send({ slotId: slot.id, symptoms: 'I want this slot while it is reserved.' });
    expect(competing.status).toBe(409);
    expect(competing.body.error.code).toBe('SLOT_UNAVAILABLE');

    const foreignCheckout = await request(app)
      .post('/api/payments/create-checkout-session')
      .set(authHeader(otherPatient))
      .send({ appointmentId: appointment.id });
    expect(foreignCheckout.status).toBe(403);

    const retryCheckout = await request(app)
      .post('/api/payments/create-checkout-session')
      .set(authHeader(patient))
      .send({ appointmentId: appointment.id });
    expect(retryCheckout.status).toBe(201);
    expect(retryCheckout.body.data.checkoutUrl).toBe(booking.body.data.checkoutUrl);
    expect(mocks.createSession).toHaveBeenCalledOnce();

    const event = paidCheckoutEvent({
      eventId: 'evt_paid_1',
      appointmentId: appointment.id,
      paymentIntentId: 'pi_paid_1',
      sessionId: `cs_test_${booking.body.data.checkoutUrl.split('/').pop()}`,
    });
    mocks.constructEvent.mockReturnValueOnce(event);
    const webhook = await webhookEvent(event);
    expect(webhook.status).toBe(200);
    expect(webhook.body.received).toBe(true);

    const settled = await request(app)
      .get(`/api/appointments/${appointment.id}`)
      .set(authHeader(patient));
    expect(settled.status).toBe(200);
    expect(settled.body.data.appointment.status).toBe('Confirmed');
    expect(settled.body.data.appointment.paymentStatus).toBe('Paid');

    const transactions = await request(app)
      .get('/api/payments/transactions')
      .set(authHeader(patient));
    expect(transactions.status).toBe(200);
    expect(transactions.body.data.transactions).toHaveLength(1);
    expect(transactions.body.data.transactions[0].paymentStatus).toBe('Paid');
    expect(transactions.body.data.transactions[0].stripePaymentIntentId).toBe('pi_paid_1');
    expect(transactions.body.data.transactions[0].paymentMethod).toBe('card');

    mocks.constructEvent.mockReturnValueOnce(event);
    const duplicate = await webhookEvent(event);
    expect(duplicate.status).toBe(200);
    expect(duplicate.body.duplicate).toBe(true);

    const transactionsAfterDuplicate = await request(app)
      .get('/api/payments/transactions')
      .set(authHeader(patient));
    expect(transactionsAfterDuplicate.body.data.transactions).toHaveLength(1);

    const checkoutAfterPaid = await request(app)
      .post('/api/payments/create-checkout-session')
      .set(authHeader(patient))
      .send({ appointmentId: appointment.id });
    expect(checkoutAfterPaid.status).toBe(409);
    expect(checkoutAfterPaid.body.error.code).toBe('ALREADY_PAID');

    const publicSlots = await request(app).get(`/api/slots?doctorId=${doctor.doctorId}`);
    expect(publicSlots.body.data.slots).toHaveLength(0);

    const adminAnalytics = await request(app)
      .get('/api/analytics/admin')
      .set(authHeader(admin));
    expect(adminAnalytics.body.data.analytics.totals.totalRevenue).toBe(5000);

    const operatorAnalytics = await request(app)
      .get('/api/analytics/operator')
      .set(authHeader(doctor.user));
    expect(operatorAnalytics.body.data.analytics.totals.totalEarnings).toBe(5000);
  });

  it('synchronizes a paid checkout on retry without creating another session and stores the receipt', async () => {
    const slot = await createSlot(app, doctor, catalog, { startTime: '12:00', consultationFee: 5000 });
    const patient = await registerUser(app);
    const appointment = await bookSlot(patient, slot.id);
    const session = {
      id: 'cs_test_paid_retry',
      status: 'complete',
      payment_status: 'paid',
      payment_intent: {
        id: 'pi_paid_retry',
        latest_charge: { receipt_url: 'https://receipt.test/paid-retry' },
      },
      metadata: { appointmentId: appointment.id },
      payment_method_types: ['card'],
    };
    mocks.sessionsRetrieve.mockResolvedValueOnce(session).mockResolvedValueOnce(session);

    const retry = await request(app).post('/api/payments/create-checkout-session')
      .set(authHeader(patient)).send({ appointmentId: appointment.id });

    expect(retry.status).toBe(409);
    expect(retry.body.error.code).toBe('ALREADY_PAID');
    expect(mocks.createSession).toHaveBeenCalledOnce();
    const history = await request(app).get('/api/payments/history').set(authHeader(patient));
    expect(history.body.data.transactions[0]).toMatchObject({
      paymentStatus: 'Paid',
      receiptUrl: 'https://receipt.test/paid-retry',
    });
  });

  it('fails the appointment and releases the slot when payment fails', async () => {
    const slot = await createSlot(app, doctor, catalog, {
      date: futureDate(4),
      startTime: '11:00',
      consultationFee: 5000,
    });
    const patient = await registerUser(app);
    const otherPatient = await registerUser(app);
    const appointment = await bookSlot(patient, slot.id);

    const failureEvent = {
      id: 'evt_fail_1',
      type: 'payment_intent.payment_failed',
      data: {
        object: {
          id: 'pi_fail_1',
          payment_method_types: ['card'],
          metadata: {
            appointmentId: appointment.id,
            transactionId: appointment.transactionId,
          },
        },
      },
    };
    mocks.constructEvent.mockReturnValueOnce(failureEvent);
    const webhook = await webhookEvent(failureEvent);
    expect(webhook.status).toBe(200);

    const failed = await request(app)
      .get(`/api/appointments/${appointment.id}`)
      .set(authHeader(patient));
    expect(failed.status).toBe(200);
    expect(failed.body.data.appointment.status).toBe('Cancelled');
    expect(failed.body.data.appointment.paymentStatus).toBe('Failed');
    expect(failed.body.data.appointment.cancellationReason).toBe('Payment failed');

    const publicSlots = await request(app).get(`/api/slots?doctorId=${doctor.doctorId}`);
    expect(publicSlots.body.data.slots).toHaveLength(1);

    const transactions = await request(app)
      .get('/api/payments/transactions')
      .set(authHeader(patient));
    expect(transactions.body.data.transactions[0].paymentStatus).toBe('Failed');

    const rebook = await request(app)
      .post('/api/appointments')
      .set(authHeader(otherPatient))
      .send({ slotId: slot.id, symptoms: 'Taking the slot after failed payment.' });
    expect(rebook.status).toBe(201);
  });

  it('refunds paid cancellations and refunds payments received after cancellation', async () => {
    const slot = await createSlot(app, doctor, catalog, {
      date: futureDate(5),
      startTime: '14:00',
      consultationFee: 5000,
    });
    const patient = await registerUser(app);
    const appointment = await bookSlot(patient, slot.id);

    const paidEvent = paidCheckoutEvent({
      eventId: 'evt_paid_refund',
      appointmentId: appointment.id,
      paymentIntentId: 'pi_refund_1',
      sessionId: 'cs_test_1',
    });
    mocks.constructEvent.mockReturnValueOnce(paidEvent);
    expect((await webhookEvent(paidEvent)).status).toBe(200);

    const cancel = await request(app)
      .patch(`/api/appointments/${appointment.id}/cancel`)
      .set(authHeader(patient))
      .send({ reason: 'I need to cancel this appointment.' });
    expect(cancel.status).toBe(200);
    expect(cancel.body.data.appointment.status).toBe('Cancelled');
    expect(cancel.body.data.appointment.paymentStatus).toBe('Refunded');
    expect(mocks.refundsCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        payment_intent: 'pi_refund_1',
        reason: 'requested_by_customer',
      }),
    );

    const transactions = await request(app)
      .get('/api/payments/transactions')
      .set(authHeader(patient));
    expect(transactions.body.data.transactions[0].paymentStatus).toBe('Refunded');

    const publicSlots = await request(app).get(`/api/slots?doctorId=${doctor.doctorId}`);
    expect(publicSlots.body.data.slots).toHaveLength(1);

    const secondSlot = await createSlot(app, doctor, catalog, {
      date: futureDate(6),
      startTime: '15:00',
      consultationFee: 5000,
    });
    const secondAppointment = await bookSlot(patient, secondSlot.id);

    const pendingCancel = await request(app)
      .patch(`/api/appointments/${secondAppointment.id}/cancel`)
      .set(authHeader(patient))
      .send({ reason: 'Changed my mind before paying.' });
    expect(pendingCancel.status).toBe(200);
    expect(pendingCancel.body.data.appointment.status).toBe('Cancelled');

    mocks.refundsCreate.mockClear();
    const lateEvent = paidCheckoutEvent({
      eventId: 'evt_late_paid',
      appointmentId: secondAppointment.id,
      paymentIntentId: 'pi_late_1',
      sessionId: 'cs_test_3',
    });
    mocks.constructEvent.mockReturnValueOnce(lateEvent);
    const lateWebhook = await webhookEvent(lateEvent);
    expect(lateWebhook.status).toBe(200);

    expect(mocks.refundsCreate).toHaveBeenCalledWith(
      expect.objectContaining({ payment_intent: 'pi_late_1' }),
      expect.objectContaining({
        idempotencyKey: `caresync_late_refund_${secondAppointment.id}`,
      }),
    );

    const lateAppointment = await request(app)
      .get(`/api/appointments/${secondAppointment.id}`)
      .set(authHeader(patient));
    expect(lateAppointment.body.data.appointment.status).toBe('Cancelled');
    expect(lateAppointment.body.data.appointment.paymentStatus).toBe('Refunded');

    const transactionsAfterLate = await request(app)
      .get('/api/payments/transactions')
      .set(authHeader(patient));
    const lateTransaction = transactionsAfterLate.body.data.transactions.find(
      (tx: { appointmentId: string }) => tx.appointmentId === secondAppointment.id,
    );
    expect(lateTransaction.paymentStatus).toBe('Refunded');
  });

  it('rejects webhook requests with an invalid Stripe signature', async () => {
    mocks.constructEvent.mockImplementationOnce(() => {
      throw new Error('bad signature');
    });
    const invalid = await request(app)
      .post('/api/payments/webhook')
      .set('stripe-signature', 'invalid')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ id: 'evt_invalid' }));
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe('INVALID_SIGNATURE');
  });
});

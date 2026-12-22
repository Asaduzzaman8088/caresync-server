import { ObjectId, type Filter, type WithId } from 'mongodb';
import type Stripe from 'stripe';
import { getCollection } from '../../config/db';
import { env } from '../../config/env';
import { COLLECTIONS } from '../../config/indexes';
import { getStripe } from '../../config/stripe';
import type {
  AppointmentDoc,
  AuthUser,
  DoctorDoc,
  SlotDoc,
  StripeEventDoc,
  TransactionDoc,
} from '../../types/domain';
import { ApiError } from '../../utils/ApiError';
import { addMinutes, buildPaginationMeta, escapeRegex } from '../../utils/helpers';
import { createConsultationCheckoutSession } from '../../utils/stripeCheckout';
import {
  failAppointmentPayment,
  getAppointment,
  markAppointmentPaid,
  type AppointmentView,
} from '../appointments/appointments.service';
import type { TransactionQuery } from './payments.validation';

export interface TransactionView {
  id: string;
  patientId: string;
  doctorId: string;
  appointmentId: string;
  stripeSessionId: string | null;
  stripePaymentIntentId: string | null;
  amount: number;
  currency: string;
  paymentStatus: TransactionDoc['paymentStatus'];
  paymentMethod: string | null;
  receiptUrl: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface TransactionListResult {
  transactions: TransactionView[];
  pagination: ReturnType<typeof buildPaginationMeta>;
}

export interface CheckoutSessionResult {
  checkoutUrl: string;
}

export interface WebhookResult {
  received: true;
  duplicate?: true;
}

export interface SessionStatusResult {
  session: {
    id: string;
    status: string | null;
    paymentStatus: string | null;
  };
  appointment: AppointmentView | null;
  transaction: TransactionView | null;
}

function transactions() {
  return getCollection<TransactionDoc>(COLLECTIONS.transactions);
}

function appointments() {
  return getCollection<AppointmentDoc>(COLLECTIONS.appointments);
}

function slots() {
  return getCollection<SlotDoc>(COLLECTIONS.slots);
}

function doctors() {
  return getCollection<DoctorDoc>(COLLECTIONS.doctors);
}

function stripeEvents() {
  return getCollection<StripeEventDoc>(COLLECTIONS.stripeEvents);
}

function toObjectId(value: string, label = 'id'): ObjectId {
  if (!ObjectId.isValid(value)) {
    throw new ApiError(400, 'INVALID_ID', `Invalid ${label}`);
  }
  return new ObjectId(value);
}

function toTransactionView(doc: TransactionDoc): TransactionView {
  return {
    id: doc._id!.toHexString(),
    patientId: doc.patientId.toHexString(),
    doctorId: doc.doctorId.toHexString(),
    appointmentId: doc.appointmentId.toHexString(),
    stripeSessionId: doc.stripeSessionId,
    stripePaymentIntentId: doc.stripePaymentIntentId,
    amount: doc.amount,
    currency: doc.currency,
    paymentStatus: doc.paymentStatus,
    paymentMethod: doc.paymentMethod,
    receiptUrl: doc.receiptUrl,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export async function createCheckoutSession(
  user: AuthUser,
  appointmentIdInput: string,
): Promise<CheckoutSessionResult> {
  if (user.role !== 'User') {
    throw new ApiError(403, 'FORBIDDEN', 'Only patients can pay for appointments');
  }

  const appointmentId = toObjectId(appointmentIdInput, 'appointment id');
  const appointment = await appointments().findOne({ _id: appointmentId });
  if (!appointment) {
    throw new ApiError(404, 'APPOINTMENT_NOT_FOUND', 'Appointment not found');
  }
  if (appointment.patientId.toHexString() !== user.id) {
    throw new ApiError(403, 'FORBIDDEN', 'You can only pay for your own appointments');
  }
  if (appointment.paymentStatus === 'Paid') {
    throw new ApiError(409, 'ALREADY_PAID', 'This appointment is already paid');
  }
  if (appointment.status !== 'Pending' || appointment.paymentStatus !== 'Pending') {
    throw new ApiError(409, 'APPOINTMENT_NOT_PAYABLE', 'This appointment can no longer be paid');
  }

  const now = new Date();
  const reservationExpiresAt = addMinutes(appointment.createdAt, env.slotReservationMinutes);
  if (reservationExpiresAt.getTime() <= now.getTime()) {
    throw new ApiError(
      409,
      'RESERVATION_EXPIRED',
      'The slot reservation has expired. Please book another slot.',
    );
  }

  const slot = await slots().findOne({ _id: appointment.slotId });
  if (
    !slot ||
    slot.status !== 'Reserved' ||
    !slot.appointmentId?.equals(appointment._id!)
  ) {
    throw new ApiError(
      409,
      'RESERVATION_EXPIRED',
      'The slot reservation is no longer valid. Please book another slot.',
    );
  }

  const doctor = await doctors().findOne({ _id: appointment.doctorId });
  if (!doctor) {
    throw new ApiError(404, 'DOCTOR_NOT_FOUND', 'Doctor not found');
  }

  const stripe = getStripe();
  let transaction: WithId<TransactionDoc> | null = await transactions().findOne({
    appointmentId: appointment._id,
  });

  if (!transaction) {
    const nowDate = new Date();
    const transactionId = appointment.transactionId ?? new ObjectId();
    const transactionDoc: TransactionDoc = {
      _id: transactionId,
      patientId: appointment.patientId,
      doctorId: appointment.doctorId,
      appointmentId: appointment._id!,
      stripeSessionId: null,
      stripePaymentIntentId: null,
      amount: appointment.consultationFee,
      currency: env.stripeCurrency,
      paymentStatus: 'Pending',
      paymentMethod: null,
      receiptUrl: null,
      createdAt: nowDate,
      updatedAt: nowDate,
    };
    await transactions().insertOne(transactionDoc);
    await appointments().updateOne(
      { _id: appointment._id },
      { $set: { transactionId, updatedAt: nowDate } },
    );
    transaction = { ...transactionDoc, _id: transactionId };
  }

  if (transaction.stripeSessionId) {
    let existingSession: Stripe.Checkout.Session;
    try {
      existingSession = await stripe.checkout.sessions.retrieve(
        transaction.stripeSessionId,
      );
    } catch {
      throw new ApiError(502, 'PAYMENT_SESSION_UNAVAILABLE', 'Unable to verify the existing checkout session. Please try again.');
    }

    if (existingSession.payment_status === 'paid') {
      await getCheckoutSessionStatus(user, existingSession.id);
      throw ApiError.conflict('ALREADY_PAID', 'This appointment is already paid. View your appointments for the updated status.');
    }
    if (existingSession.status === 'expired') {
      await handleCheckoutExpired(existingSession);
      throw ApiError.conflict('RESERVATION_EXPIRED', 'This checkout session has expired. Please book another slot.');
    }
    if (existingSession.status === 'open' && existingSession.url) {
      return { checkoutUrl: existingSession.url };
    }
    throw ApiError.conflict('PAYMENT_PROCESSING', 'This checkout session is being processed. Please check your appointment status shortly.');
  }

  try {
    const session = await createConsultationCheckoutSession({
      appointmentId: appointment._id!.toHexString(),
      transactionId: transaction._id!.toHexString(),
      patientId: appointment.patientId.toHexString(),
      doctorId: appointment.doctorId.toHexString(),
      doctorName: doctor.fullName,
      patientEmail: user.email,
      consultationFee: appointment.consultationFee,
      consultationMode: appointment.consultationMode,
      slotDate: slot.date,
      startTime: slot.startTime,
      endTime: slot.endTime,
    });

    if (!session.url) {
      throw new Error('Stripe did not return a checkout URL');
    }

    await transactions().updateOne(
      { _id: transaction._id },
      {
        $set: {
          stripeSessionId: session.id,
          paymentStatus: 'Pending',
          updatedAt: new Date(),
        },
      },
    );

    return { checkoutUrl: session.url };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(
      502,
      'PAYMENT_INIT_FAILED',
      'Unable to start the payment session. Please try again.',
    );
  }
}

export async function listTransactions(
  user: AuthUser,
  query: TransactionQuery,
): Promise<TransactionListResult> {
  const filter: Filter<TransactionDoc> = {};

  if (user.role === 'User') {
    filter.patientId = toObjectId(user.id, 'patient id');
  } else if (user.role === 'Operator') {
    const doctorId = toObjectId(user.id, 'user id');
    const doctor = await doctors().findOne({ userId: doctorId });
    if (!doctor) {
      return {
        transactions: [],
        pagination: buildPaginationMeta(query.page, query.pageSize, 0),
      };
    }
    filter.doctorId = doctor._id;
  } else if (user.role === 'Admin') {
    if (query.doctorId) filter.doctorId = toObjectId(query.doctorId, 'doctor id');
    if (query.patientId) filter.patientId = toObjectId(query.patientId, 'patient id');
  } else {
    throw new ApiError(403, 'FORBIDDEN', 'Insufficient permissions');
  }

  if (query.appointmentId) {
    filter.appointmentId = toObjectId(query.appointmentId, 'appointment id');
  }
  if (query.paymentStatus) {
    filter.paymentStatus = query.paymentStatus;
  }
  if (query.from || query.to) {
    filter.createdAt = {
      ...(query.from ? { $gte: new Date(`${query.from}T00:00:00.000Z`) } : {}),
      ...(query.to ? { $lte: new Date(`${query.to}T23:59:59.999Z`) } : {}),
    };
  }
  if (query.search) {
    const regex = new RegExp(escapeRegex(query.search), 'i');
    filter.$or = [
      { stripeSessionId: regex },
      { stripePaymentIntentId: regex },
      ...(ObjectId.isValid(query.search) ? [{ _id: new ObjectId(query.search) }] : []),
    ];
  }

  const skip = (query.page - 1) * query.pageSize;
  const [docs, total] = await Promise.all([
    transactions()
      .find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(query.pageSize)
      .toArray(),
    transactions().countDocuments(filter),
  ]);

  return {
    transactions: docs.map(toTransactionView),
    pagination: buildPaginationMeta(query.page, query.pageSize, total),
  };
}

export async function getTransaction(
  user: AuthUser,
  id: string,
): Promise<TransactionView> {
  const transactionId = toObjectId(id, 'transaction id');
  const transaction = await transactions().findOne({ _id: transactionId });
  if (!transaction) {
    throw new ApiError(404, 'TRANSACTION_NOT_FOUND', 'Transaction not found');
  }

  if (user.role === 'User') {
    if (transaction.patientId.toHexString() !== user.id) {
      throw new ApiError(403, 'FORBIDDEN', 'You do not have access to this transaction');
    }
  } else if (user.role === 'Operator') {
    const doctor = await doctors().findOne({ userId: toObjectId(user.id, 'user id') });
    if (!doctor || !transaction.doctorId.equals(doctor._id!)) {
      throw new ApiError(403, 'FORBIDDEN', 'You do not have access to this transaction');
    }
  } else if (user.role !== 'Admin') {
    throw new ApiError(403, 'FORBIDDEN', 'Insufficient permissions');
  }

  return toTransactionView(transaction);
}

export async function getCheckoutSessionStatus(
  user: AuthUser,
  sessionId: string,
): Promise<SessionStatusResult> {
  const stripe = getStripe();
  let session: Stripe.Checkout.Session;
  try {
    session = await stripe.checkout.sessions.retrieve(sessionId, { expand: ['payment_intent.latest_charge'] });
  } catch {
    throw new ApiError(404, 'SESSION_NOT_FOUND', 'Checkout session not found');
  }

  const sessionTransaction = await transactions().findOne({ stripeSessionId: sessionId });
  const appointmentIdRaw =
    session.metadata?.appointmentId ??
    session.client_reference_id ??
    sessionTransaction?.appointmentId.toHexString() ??
    null;
  const appointmentObjectId =
    appointmentIdRaw && ObjectId.isValid(appointmentIdRaw)
      ? new ObjectId(appointmentIdRaw)
      : sessionTransaction?.appointmentId ?? null;

  const transaction =
    sessionTransaction ??
    (appointmentObjectId
      ? await transactions().findOne({ appointmentId: appointmentObjectId })
      : null);
  const appointment =
    appointmentObjectId !== null
      ? await appointments().findOne({ _id: appointmentObjectId })
      : null;

  if (!transaction && !appointment) {
    throw new ApiError(404, 'SESSION_NOT_FOUND', 'Checkout session not found');
  }

  if (user.role === 'User') {
    const ownerId = transaction?.patientId.toHexString() ?? appointment?.patientId.toHexString();
    if (ownerId !== user.id) {
      throw new ApiError(403, 'FORBIDDEN', 'You do not have access to this checkout session');
    }
  } else if (user.role === 'Operator') {
    const doctor = await doctors().findOne({ userId: toObjectId(user.id, 'user id') });
    const doctorId = transaction?.doctorId.toHexString() ?? appointment?.doctorId.toHexString();
    if (!doctor || doctorId !== doctor._id!.toHexString()) {
      throw new ApiError(403, 'FORBIDDEN', 'You do not have access to this checkout session');
    }
  } else if (user.role !== 'Admin') {
    throw new ApiError(403, 'FORBIDDEN', 'Insufficient permissions');
  }

  const paymentIntentId =
    typeof session.payment_intent === 'string'
      ? session.payment_intent
      : session.payment_intent?.id ?? null;

  if (session.status === 'expired') {
    await handleCheckoutExpired(session);
  } else if (
    session.payment_status === 'paid' &&
    appointmentIdRaw &&
    paymentIntentId
  ) {
    await settlePaidAppointment({
      appointmentId: appointmentIdRaw,
      paymentIntentId,
      paymentMethod: session.payment_method_types?.[0] ?? null,
      receiptUrl: typeof session.payment_intent === 'object' && session.payment_intent
        ? await receiptUrlForPaymentIntent(session.payment_intent)
        : null,
      stripeSessionId: session.id,
    });
  }

  const freshTransaction = transaction
    ? await transactions().findOne({ _id: transaction._id })
    : null;
  let appointmentView: AppointmentView | null = null;
  if (appointmentIdRaw) {
    try {
      appointmentView = await getAppointment(user, appointmentIdRaw);
    } catch {
      appointmentView = null;
    }
  }

  return {
    session: {
      id: session.id,
      status: session.status ?? null,
      paymentStatus: session.payment_status ?? null,
    },
    appointment: appointmentView,
    transaction: freshTransaction ? toTransactionView(freshTransaction) : null,
  };
}

async function refundLatePayment(
  appointment: AppointmentDoc,
  transaction: TransactionDoc | null,
  paymentIntentId: string,
  options: {
    paymentMethod?: string | null;
    stripeSessionId?: string | null;
  },
): Promise<void> {
  if (transaction?.paymentStatus === 'Refunded') {
    if (appointment.paymentStatus !== 'Refunded') {
      await appointments().updateOne(
        { _id: appointment._id },
        { $set: { paymentStatus: 'Refunded', updatedAt: new Date() } },
      );
    }
    return;
  }

  const stripe = getStripe();
  try {
    await stripe.refunds.create(
      {
        payment_intent: paymentIntentId,
        reason: 'requested_by_customer',
        metadata: { appointmentId: appointment._id!.toHexString() },
      },
      { idempotencyKey: `caresync_late_refund_${appointment._id!.toHexString()}` },
    );
  } catch {
    throw new ApiError(
      502,
      'REFUND_FAILED',
      'Unable to refund a payment received after cancellation.',
    );
  }

  const now = new Date();
  await transactions().updateOne(
    { appointmentId: appointment._id },
    {
      $set: {
        paymentStatus: 'Refunded',
        stripePaymentIntentId: paymentIntentId,
        ...(options.paymentMethod ? { paymentMethod: options.paymentMethod } : {}),
        ...(options.stripeSessionId ? { stripeSessionId: options.stripeSessionId } : {}),
        updatedAt: now,
      },
    },
  );
  await appointments().updateOne(
    { _id: appointment._id },
    { $set: { paymentStatus: 'Refunded', updatedAt: now } },
  );
}

async function settlePaidAppointment(params: {
  appointmentId: string;
  paymentIntentId: string;
  paymentMethod: string | null;
  receiptUrl: string | null;
  stripeSessionId?: string | null;
}): Promise<void> {
  if (!ObjectId.isValid(params.appointmentId)) return;
  const appointmentId = new ObjectId(params.appointmentId);
  const appointment = await appointments().findOne({ _id: appointmentId });
  if (!appointment) return;

  let transaction = await transactions().findOne({ appointmentId });

  if (appointment.status === 'Cancelled' || !appointment.active) {
    await refundLatePayment(appointment, transaction, params.paymentIntentId, {
      paymentMethod: params.paymentMethod,
      stripeSessionId: params.stripeSessionId,
    });
    return;
  }

  const updated = await markAppointmentPaid(appointmentId, params.paymentIntentId);
  if (!updated) return;

  if (updated.status === 'Cancelled' || updated.paymentStatus !== 'Paid') {
    transaction = await transactions().findOne({ appointmentId });
    if (updated.status === 'Cancelled' || updated.paymentStatus === 'Refunded') {
      await refundLatePayment(updated, transaction, params.paymentIntentId, {
        paymentMethod: params.paymentMethod,
        stripeSessionId: params.stripeSessionId,
      });
    }
    return;
  }

  const now = new Date();
  if (transaction) {
    await transactions().updateOne(
      { _id: transaction._id },
      {
        $set: {
          paymentStatus: 'Paid',
          stripePaymentIntentId: params.paymentIntentId,
          ...(params.paymentMethod ? { paymentMethod: params.paymentMethod } : {}),
          ...(params.receiptUrl ? { receiptUrl: params.receiptUrl } : {}),
          ...(params.stripeSessionId ? { stripeSessionId: params.stripeSessionId } : {}),
          updatedAt: now,
        },
      },
    );
  } else {
    const transactionDoc: TransactionDoc = {
      _id: updated.transactionId ?? new ObjectId(),
      patientId: updated.patientId,
      doctorId: updated.doctorId,
      appointmentId: updated._id!,
      stripeSessionId: params.stripeSessionId ?? null,
      stripePaymentIntentId: params.paymentIntentId,
      amount: updated.consultationFee,
      currency: env.stripeCurrency,
      paymentStatus: 'Paid',
      paymentMethod: params.paymentMethod,
      receiptUrl: params.receiptUrl,
      createdAt: now,
      updatedAt: now,
    };
    await transactions().insertOne(transactionDoc);
    if (!updated.transactionId) {
      await appointments().updateOne(
        { _id: updated._id },
        { $set: { transactionId: transactionDoc._id, updatedAt: now } },
      );
    }
  }
}

async function handleCheckoutPaid(session: Stripe.Checkout.Session): Promise<void> {
  if (session.payment_status !== 'paid') return;
  const appointmentId = session.metadata?.appointmentId ?? session.client_reference_id ?? null;
  const paymentIntentId =
    typeof session.payment_intent === 'string'
      ? session.payment_intent
      : session.payment_intent?.id ?? null;
  if (!appointmentId || !paymentIntentId) return;

  await settlePaidAppointment({
    appointmentId,
    paymentIntentId,
    paymentMethod: session.payment_method_types?.[0] ?? null,
    receiptUrl: null,
    stripeSessionId: session.id,
  });
}

async function handlePaymentIntentSucceeded(
  paymentIntent: Stripe.PaymentIntent,
): Promise<void> {
  const appointmentId = paymentIntent.metadata?.appointmentId ?? null;
  if (!appointmentId) return;

  await settlePaidAppointment({
    appointmentId,
    paymentIntentId: paymentIntent.id,
    paymentMethod: paymentIntent.payment_method_types?.[0] ?? null,
    receiptUrl: await receiptUrlForPaymentIntent(paymentIntent),
  });
}

async function receiptUrlForPaymentIntent(paymentIntent: Stripe.PaymentIntent): Promise<string | null> {
  try {
    if (typeof paymentIntent.latest_charge === 'string') {
      const charge = await getStripe().charges.retrieve(paymentIntent.latest_charge);
      return charge.receipt_url ?? null;
    } else if (paymentIntent.latest_charge && typeof paymentIntent.latest_charge === 'object') {
      return paymentIntent.latest_charge.receipt_url ?? null;
    }
  } catch {
    return null;
  }
  return null;
}

async function handleCheckoutExpired(session: Stripe.Checkout.Session): Promise<void> {
  const sessionTransaction = await transactions().findOne({
    stripeSessionId: session.id,
  });
  const appointmentId =
    session.metadata?.appointmentId ??
    session.client_reference_id ??
    sessionTransaction?.appointmentId.toHexString() ??
    null;

  if (appointmentId && ObjectId.isValid(appointmentId)) {
    const appointment = await appointments().findOne({
      _id: new ObjectId(appointmentId),
    });
    if (!appointment) return;
    if (appointment.status !== 'Pending' || appointment.paymentStatus !== 'Pending') {
      return;
    }

    await failAppointmentPayment(appointment._id!, undefined);
    await appointments().updateOne(
      { _id: appointment._id, status: 'Cancelled' },
      { $set: { cancellationReason: 'Payment session expired', updatedAt: new Date() } },
    );
    return;
  }

  await transactions().updateOne(
    { stripeSessionId: session.id, paymentStatus: 'Pending' },
    { $set: { paymentStatus: 'Failed', updatedAt: new Date() } },
  );
}

async function handlePaymentIntentFailed(
  paymentIntent: Stripe.PaymentIntent,
): Promise<void> {
  const appointmentId = paymentIntent.metadata?.appointmentId ?? null;
  if (appointmentId && ObjectId.isValid(appointmentId)) {
    const appointment = await appointments().findOne({
      _id: new ObjectId(appointmentId),
    });
    if (appointment && appointment.status === 'Pending' && appointment.paymentStatus === 'Pending') {
      await failAppointmentPayment(appointment._id!, paymentIntent.id);
      await transactions().updateOne(
        { appointmentId: appointment._id },
        {
          $set: {
            paymentStatus: 'Failed',
            stripePaymentIntentId: paymentIntent.id,
            updatedAt: new Date(),
          },
        },
      );
    }
    return;
  }

  const transactionId = paymentIntent.metadata?.transactionId ?? null;
  if (transactionId && ObjectId.isValid(transactionId)) {
    await transactions().updateOne(
      { _id: new ObjectId(transactionId), paymentStatus: 'Pending' },
      {
        $set: {
          paymentStatus: 'Failed',
          stripePaymentIntentId: paymentIntent.id,
          updatedAt: new Date(),
        },
      },
    );
  }
}

async function handleChargeRefunded(charge: Stripe.Charge): Promise<void> {
  const paymentIntentId =
    typeof charge.payment_intent === 'string'
      ? charge.payment_intent
      : charge.payment_intent?.id ?? null;
  if (!paymentIntentId) return;

  const transaction = await transactions().findOne({
    stripePaymentIntentId: paymentIntentId,
  });
  if (!transaction) return;

  const now = new Date();
  await transactions().updateOne(
    { _id: transaction._id },
    { $set: { paymentStatus: 'Refunded', updatedAt: now } },
  );
  await appointments().updateOne(
    { _id: transaction.appointmentId },
    { $set: { paymentStatus: 'Refunded', updatedAt: now } },
  );
}

async function processEvent(event: Stripe.Event): Promise<void> {
  switch (event.type) {
    case 'checkout.session.completed': {
      await handleCheckoutPaid(event.data.object as Stripe.Checkout.Session);
      break;
    }
    case 'checkout.session.async_payment_succeeded': {
      await handleCheckoutPaid(event.data.object as Stripe.Checkout.Session);
      break;
    }
    case 'checkout.session.expired': {
      await handleCheckoutExpired(event.data.object as Stripe.Checkout.Session);
      break;
    }
    case 'payment_intent.succeeded': {
      await handlePaymentIntentSucceeded(event.data.object as Stripe.PaymentIntent);
      break;
    }
    case 'payment_intent.payment_failed': {
      await handlePaymentIntentFailed(event.data.object as Stripe.PaymentIntent);
      break;
    }
    case 'charge.refunded': {
      await handleChargeRefunded(event.data.object as Stripe.Charge);
      break;
    }
    default:
      break;
  }
}

export async function handleStripeWebhook(
  rawBody: Buffer,
  signature: string | undefined,
): Promise<WebhookResult> {
  if (!env.stripeWebhookSecret) {
    throw new ApiError(
      503,
      'WEBHOOK_NOT_CONFIGURED',
      'Stripe webhook secret is not configured',
    );
  }
  if (!signature) {
    throw new ApiError(400, 'MISSING_SIGNATURE', 'Missing Stripe signature header');
  }

  const stripe = getStripe();
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(rawBody, signature, env.stripeWebhookSecret);
  } catch {
    throw new ApiError(400, 'INVALID_SIGNATURE', 'Invalid Stripe webhook signature');
  }

  try {
    await stripeEvents().insertOne({
      eventId: event.id,
      type: event.type,
      processedAt: new Date(),
    });
  } catch (error) {
    if (error instanceof Error && (error as { code?: number }).code === 11000) {
      return { received: true, duplicate: true };
    }
    throw error;
  }

  try {
    await processEvent(event);
  } catch (error) {
    await stripeEvents().deleteOne({ eventId: event.id });
    throw error;
  }

  return { received: true };
}

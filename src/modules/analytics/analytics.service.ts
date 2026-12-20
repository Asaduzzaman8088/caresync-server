import { ObjectId } from 'mongodb';
import { getCollection } from '../../config/db';
import { COLLECTIONS } from '../../config/indexes';
import type {
  AppointmentDoc,
  AppointmentStatus,
  AuthUser,
  DepartmentDoc,
  DoctorDoc,
  ReviewDoc,
  TransactionDoc,
  UserDoc,
} from '../../types/domain';
import { ApiError } from '../../utils/ApiError';

export interface StatusCount {
  status: AppointmentStatus;
  count: number;
}

export interface RevenueMonthPoint {
  month: string;
  revenue: number;
  paidTransactions: number;
  appointments: number;
}

export interface PopularDepartmentRow {
  departmentId: string;
  name: string;
  appointmentCount: number;
}

export interface TopDoctorRow {
  doctorId: string;
  fullName: string;
  specialization: string;
  rating: number;
  totalReviews: number;
  completedAppointments: number;
  revenue: number;
}

export interface AdminRecentAppointment {
  id: string;
  appointmentDate: Date;
  startTime: string;
  endTime: string;
  status: AppointmentStatus;
  paymentStatus: AppointmentDoc['paymentStatus'];
  consultationFee: number;
  doctorName: string | null;
  patientName: string | null;
}

export interface AdminAnalytics {
  totals: {
    totalUsers: number;
    patients: number;
    verifiedDoctors: number;
    pendingDoctors: number;
    totalAppointments: number;
    completedAppointments: number;
    cancelledAppointments: number;
    totalRevenue: number;
    totalRefunded: number;
  };
  appointmentsByStatus: StatusCount[];
  revenueByMonth: RevenueMonthPoint[];
  topDoctors: TopDoctorRow[];
  popularDepartments: PopularDepartmentRow[];
  recentAppointments: AdminRecentAppointment[];
}

export interface OperatorUpcomingAppointment {
  id: string;
  appointmentDate: Date;
  startTime: string;
  endTime: string;
  status: AppointmentStatus;
  paymentStatus: AppointmentDoc['paymentStatus'];
  consultationMode: AppointmentDoc['consultationMode'];
  consultationFee: number;
  patientName: string | null;
}

export interface OperatorRecentReview {
  id: string;
  rating: number;
  comment: string | null;
  createdAt: Date;
  patientName: string | null;
  patientImage: string | null;
}

export interface OperatorAnalytics {
  doctor: {
    id: string;
    fullName: string;
    specialization: string;
    rating: number;
    totalReviews: number;
    consultationFee: number;
    verificationStatus: DoctorDoc['verificationStatus'];
    isActive: boolean;
  } | null;
  totals: {
    totalAppointments: number;
    completedAppointments: number;
    upcomingAppointments: number;
    cancelledAppointments: number;
    totalPatients: number;
    totalEarnings: number;
  };
  averageRating: number;
  totalReviews: number;
  appointmentsByStatus: StatusCount[];
  earningsByMonth: RevenueMonthPoint[];
  upcomingAppointments: OperatorUpcomingAppointment[];
  recentReviews: OperatorRecentReview[];
}

const STATUSES: AppointmentStatus[] = [
  'Pending',
  'Confirmed',
  'In-Progress',
  'Completed',
  'Cancelled',
];

function appointments() {
  return getCollection<AppointmentDoc>(COLLECTIONS.appointments);
}

function transactions() {
  return getCollection<TransactionDoc>(COLLECTIONS.transactions);
}

function doctors() {
  return getCollection<DoctorDoc>(COLLECTIONS.doctors);
}

function users() {
  return getCollection<UserDoc>(COLLECTIONS.users);
}

function reviews() {
  return getCollection<ReviewDoc>(COLLECTIONS.reviews);
}

function monthWindow(now: Date): { keys: string[]; start: Date } {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1));
  const keys: string[] = [];
  for (let i = 0; i < 12; i += 1) {
    const date = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + i, 1));
    keys.push(`${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return { keys, start };
}

function fillStatusCounts(rows: Array<{ _id: AppointmentStatus; count: number }>): StatusCount[] {
  const map = new Map(rows.map((row) => [row._id, row.count]));
  return STATUSES.map((status) => ({ status, count: map.get(status) ?? 0 }));
}

async function monthlyStats(
  match: Record<string, unknown>,
  now: Date,
): Promise<RevenueMonthPoint[]> {
  const { keys, start } = monthWindow(now);
  const [transactionRows, appointmentRows] = await Promise.all([
    transactions()
      .aggregate<{ month: string; revenue: number; paidTransactions: number }>([
        {
          $match: {
            ...match,
            paymentStatus: 'Paid',
            createdAt: { $gte: start },
          },
        },
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m', date: '$createdAt' } },
            revenue: { $sum: '$amount' },
            paidTransactions: { $sum: 1 },
          },
        },
        {
          $project: {
            _id: 0,
            month: '$_id',
            revenue: 1,
            paidTransactions: 1,
          },
        },
      ])
      .toArray(),
    appointments()
      .aggregate<{ month: string; appointments: number }>([
        {
          $match: {
            ...match,
            appointmentDate: { $gte: start },
          },
        },
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m', date: '$appointmentDate' } },
            appointments: { $sum: 1 },
          },
        },
        {
          $project: {
            _id: 0,
            month: '$_id',
            appointments: 1,
          },
        },
      ])
      .toArray(),
  ]);

  const revenueMap = new Map(transactionRows.map((row) => [row.month, row]));
  const appointmentMap = new Map(appointmentRows.map((row) => [row.month, row]));
  return keys.map((month) => ({
    month,
    revenue: revenueMap.get(month)?.revenue ?? 0,
    paidTransactions: revenueMap.get(month)?.paidTransactions ?? 0,
    appointments: appointmentMap.get(month)?.appointments ?? 0,
  }));
}

export async function getAdminAnalytics(): Promise<AdminAnalytics> {
  const now = new Date();
  const [
    allUserCount,
    patientCount,
    verifiedDoctorCount,
    pendingDoctorCount,
    totalAppointments,
    completedAppointments,
    cancelledAppointments,
    revenueAgg,
    refundAgg,
    statusRows,
    monthlyRevenue,
    topDoctorRows,
    popularDepartmentRows,
    recentDocs,
  ] = await Promise.all([
    users().countDocuments({}),
    users().countDocuments({ role: 'User' }),
    doctors().countDocuments({ isVerified: true, isActive: true }),
    doctors().countDocuments({ verificationStatus: 'Pending' }),
    appointments().countDocuments({}),
    appointments().countDocuments({ status: 'Completed' }),
    appointments().countDocuments({ status: 'Cancelled' }),
    transactions()
      .aggregate<{ total: number }>([
        { $match: { paymentStatus: 'Paid' } },
        { $group: { _id: null, total: { $sum: '$amount' } } },
        { $project: { _id: 0, total: 1 } },
      ])
      .toArray(),
    transactions()
      .aggregate<{ total: number }>([
        { $match: { paymentStatus: 'Refunded' } },
        { $group: { _id: null, total: { $sum: '$amount' } } },
        { $project: { _id: 0, total: 1 } },
      ])
      .toArray(),
    appointments()
      .aggregate<{ _id: AppointmentStatus; count: number }>([
        { $group: { _id: '$status', count: { $sum: 1 } } },
        { $project: { _id: 1, count: 1 } },
      ])
      .toArray(),
    monthlyStats({}, now),
    appointments()
      .aggregate<{
        _id: ObjectId;
        completedAppointments: number;
        revenue: number;
      }>([
        { $match: { status: 'Completed' } },
        {
          $group: {
            _id: '$doctorId',
            completedAppointments: { $sum: 1 },
            revenue: { $sum: '$consultationFee' },
          },
        },
        { $sort: { completedAppointments: -1, revenue: -1 } },
        { $limit: 5 },
        {
          $project: {
            _id: 1,
            completedAppointments: 1,
            revenue: 1,
          },
        },
      ])
      .toArray(),
    appointments()
      .aggregate<{ _id: ObjectId; appointmentCount: number }>([
        {
          $lookup: {
            from: COLLECTIONS.doctors,
            localField: 'doctorId',
            foreignField: '_id',
            as: 'doctor',
          },
        },
        { $unwind: '$doctor' },
        { $match: { 'doctor.departmentId': { $ne: null } } },
        {
          $group: {
            _id: '$doctor.departmentId',
            appointmentCount: { $sum: 1 },
          },
        },
        { $sort: { appointmentCount: -1 } },
        { $limit: 5 },
        { $project: { _id: 1, appointmentCount: 1 } },
      ])
      .toArray(),
    appointments().find({}).sort({ createdAt: -1 }).limit(5).toArray(),
  ]);

  const popularDepartmentIds = popularDepartmentRows.map((row) => row._id);
  const popularDepartmentDocs = popularDepartmentIds.length
    ? await getCollection<DepartmentDoc>(COLLECTIONS.departments)
        .find({ _id: { $in: popularDepartmentIds } }, { projection: { name: 1 } })
        .toArray()
    : [];
  const departmentNameMap = new Map(
    popularDepartmentDocs.map((doc) => [doc._id!.toHexString(), doc.name]),
  );

  const topDoctorIds = topDoctorRows.map((row) => row._id);
  const doctorDocs = topDoctorIds.length
    ? await doctors().find({ _id: { $in: topDoctorIds } }).toArray()
    : [];
  const doctorMap = new Map(doctorDocs.map((doc) => [doc._id!.toHexString(), doc]));

  const recentPatientIds = [
    ...new Set(recentDocs.map((doc) => doc.patientId.toHexString())),
  ].map((id) => new ObjectId(id));
  const recentDoctorIds = [
    ...new Set(recentDocs.map((doc) => doc.doctorId.toHexString())),
  ].map((id) => new ObjectId(id));
  const [recentPatients, recentDoctors] = await Promise.all([
    recentPatientIds.length
      ? users().find({ _id: { $in: recentPatientIds } }, { projection: { name: 1 } }).toArray()
      : [],
    recentDoctorIds.length
      ? doctors()
          .find({ _id: { $in: recentDoctorIds } }, { projection: { fullName: 1 } })
          .toArray()
      : [],
  ]);
  const patientNameMap = new Map(
    recentPatients.map((doc) => [doc._id!.toHexString(), doc.name]),
  );
  const doctorNameMap = new Map(
    recentDoctors.map((doc) => [doc._id!.toHexString(), doc.fullName]),
  );

  return {
    totals: {
      totalUsers: allUserCount,
      patients: patientCount,
      verifiedDoctors: verifiedDoctorCount,
      pendingDoctors: pendingDoctorCount,
      totalAppointments,
      completedAppointments,
      cancelledAppointments,
      totalRevenue: revenueAgg[0]?.total ?? 0,
      totalRefunded: refundAgg[0]?.total ?? 0,
    },
    appointmentsByStatus: fillStatusCounts(statusRows),
    revenueByMonth: monthlyRevenue,
    topDoctors: topDoctorRows.map((row) => {
      const doctor = doctorMap.get(row._id.toHexString());
      return {
        doctorId: row._id.toHexString(),
        fullName: doctor?.fullName ?? 'Unknown doctor',
        specialization: doctor?.specialization ?? '',
        rating: doctor?.rating ?? 0,
        totalReviews: doctor?.totalReviews ?? 0,
        completedAppointments: row.completedAppointments,
        revenue: row.revenue,
      };
    }),
    popularDepartments: popularDepartmentRows.map((row) => ({
      departmentId: row._id.toHexString(),
      name: departmentNameMap.get(row._id.toHexString()) ?? 'Unknown department',
      appointmentCount: row.appointmentCount,
    })),
    recentAppointments: recentDocs.map((doc) => ({
      id: doc._id!.toHexString(),
      appointmentDate: doc.appointmentDate,
      startTime: doc.startTime,
      endTime: doc.endTime,
      status: doc.status,
      paymentStatus: doc.paymentStatus,
      consultationFee: doc.consultationFee,
      doctorName: doctorNameMap.get(doc.doctorId.toHexString()) ?? null,
      patientName: patientNameMap.get(doc.patientId.toHexString()) ?? null,
    })),
  };
}

export async function getOperatorAnalytics(user: AuthUser): Promise<OperatorAnalytics> {
  if (!ObjectId.isValid(user.id)) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required');
  }
  const doctor = await doctors().findOne({ userId: new ObjectId(user.id) });
  if (!doctor) {
    return {
      doctor: null,
      totals: {
        totalAppointments: 0,
        completedAppointments: 0,
        upcomingAppointments: 0,
        cancelledAppointments: 0,
        totalPatients: 0,
        totalEarnings: 0,
      },
      appointmentsByStatus: fillStatusCounts([]),
      averageRating: 0,
      totalReviews: 0,
      earningsByMonth: [],
      upcomingAppointments: [],
      recentReviews: [],
    };
  }

  const now = new Date();
  const doctorId = doctor._id!;
  const [
    totalAppointments,
    completedAppointments,
    upcomingCount,
    cancelledAppointments,
    totalPatients,
    earningsAgg,
    statusRows,
    ratingAgg,
    monthlyEarnings,
    upcomingDocs,
    reviewDocs,
  ] = await Promise.all([
    appointments().countDocuments({ doctorId }),
    appointments().countDocuments({ doctorId, status: 'Completed' }),
    appointments().countDocuments({
      doctorId,
      status: { $in: ['Pending', 'Confirmed', 'In-Progress'] },
      appointmentDate: { $gte: now },
    }),
    appointments().countDocuments({ doctorId, status: 'Cancelled' }),
    appointments().distinct('patientId', { doctorId }),
    transactions()
      .aggregate<{ total: number }>([
        { $match: { doctorId, paymentStatus: 'Paid' } },
        { $group: { _id: null, total: { $sum: '$amount' } } },
        { $project: { _id: 0, total: 1 } },
      ])
      .toArray(),
    appointments()
      .aggregate<{ _id: AppointmentStatus; count: number }>([
        { $match: { doctorId } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
        { $project: { _id: 1, count: 1 } },
      ])
      .toArray(),
    reviews()
      .aggregate<{ averageRating: number; totalReviews: number }>([
        { $match: { doctorId } },
        {
          $group: {
            _id: '$doctorId',
            averageRating: { $avg: '$rating' },
            totalReviews: { $sum: 1 },
          },
        },
        {
          $project: {
            _id: 0,
            averageRating: { $round: ['$averageRating', 2] },
            totalReviews: 1,
          },
        },
      ])
      .toArray(),
    monthlyStats({ doctorId }, now),
    appointments()
      .find({
        doctorId,
        status: { $in: ['Pending', 'Confirmed', 'In-Progress'] },
        appointmentDate: { $gte: now },
      })
      .sort({ appointmentDate: 1 })
      .limit(5)
      .toArray(),
    reviews().find({ doctorId }).sort({ createdAt: -1 }).limit(5).toArray(),
  ]);

  const patientIds = [
    ...new Set([
      ...upcomingDocs.map((doc) => doc.patientId.toHexString()),
      ...reviewDocs.map((doc) => doc.patientId.toHexString()),
    ]),
  ].map((id) => new ObjectId(id));
  const patientDocs = patientIds.length
    ? await users().find({ _id: { $in: patientIds } }).toArray()
    : [];
  const patientMap = new Map(patientDocs.map((doc) => [doc._id!.toHexString(), doc]));

  return {
    doctor: {
      id: doctorId.toHexString(),
      fullName: doctor.fullName,
      specialization: doctor.specialization,
      rating: doctor.rating,
      totalReviews: doctor.totalReviews,
      consultationFee: doctor.consultationFee,
      verificationStatus: doctor.verificationStatus,
      isActive: doctor.isActive,
    },
    totals: {
      totalAppointments,
      completedAppointments,
      upcomingAppointments: upcomingCount,
      cancelledAppointments,
      totalPatients: totalPatients.length,
      totalEarnings: earningsAgg[0]?.total ?? 0,
    },
    averageRating: ratingAgg[0]?.averageRating ?? 0,
    totalReviews: ratingAgg[0]?.totalReviews ?? 0,
    appointmentsByStatus: fillStatusCounts(statusRows),
    earningsByMonth: monthlyEarnings,
    upcomingAppointments: upcomingDocs.map((doc) => ({
      id: doc._id!.toHexString(),
      appointmentDate: doc.appointmentDate,
      startTime: doc.startTime,
      endTime: doc.endTime,
      status: doc.status,
      paymentStatus: doc.paymentStatus,
      consultationMode: doc.consultationMode,
      consultationFee: doc.consultationFee,
      patientName: patientMap.get(doc.patientId.toHexString())?.name ?? null,
    })),
    recentReviews: reviewDocs.map((doc) => {
      const patient = patientMap.get(doc.patientId.toHexString());
      return {
        id: doc._id!.toHexString(),
        rating: doc.rating,
        comment: doc.comment,
        createdAt: doc.createdAt,
        patientName: patient?.name ?? null,
        patientImage: patient?.image ?? null,
      };
    }),
  };
}

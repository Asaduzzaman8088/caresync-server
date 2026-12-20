import { ObjectId } from 'mongodb';
import { getCollection } from '../../config/db';
import { COLLECTIONS } from '../../config/indexes';
import type { DepartmentDoc } from '../../types/domain';
import { ApiError } from '../../utils/ApiError';
import { slugify } from '../../utils/helpers';
import type { CreateDepartmentInput, UpdateDepartmentInput } from './departments.validation';

export interface DepartmentView {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  icon: string | null;
  image: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export function toDepartmentView(doc: DepartmentDoc): DepartmentView {
  return {
    id: doc._id!.toHexString(),
    name: doc.name,
    slug: doc.slug,
    description: doc.description,
    icon: doc.icon,
    image: doc.image,
    isActive: doc.isActive,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function departments() {
  return getCollection<DepartmentDoc>(COLLECTIONS.departments);
}

export async function listDepartments(includeInactive = false): Promise<DepartmentView[]> {
  const docs = await departments()
    .find(includeInactive ? {} : { isActive: true })
    .sort({ name: 1 })
    .toArray();
  return docs.map(toDepartmentView);
}

export async function findDepartment(
  idOrSlug: string,
  includeInactive = false,
): Promise<DepartmentDoc> {
  const filter = ObjectId.isValid(idOrSlug)
    ? { _id: new ObjectId(idOrSlug) }
    : { slug: idOrSlug };
  const doc = await departments().findOne(filter);
  if (!doc || (!includeInactive && !doc.isActive)) {
    throw new ApiError(404, 'DEPARTMENT_NOT_FOUND', 'Department not found');
  }
  return doc;
}

export async function createDepartment(
  input: CreateDepartmentInput,
): Promise<DepartmentView> {
  const slug = input.slug ?? slugify(input.name);
  if (!slug) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Department slug is required');
  }

  const existing = await departments().findOne({ slug });
  if (existing) {
    throw new ApiError(409, 'DEPARTMENT_EXISTS', 'A department with this slug already exists');
  }

  const now = new Date();
  const doc: DepartmentDoc = {
    name: input.name.trim(),
    slug,
    description: input.description?.trim() || null,
    icon: input.icon?.trim() || null,
    image: input.image ?? null,
    isActive: input.isActive ?? true,
    createdAt: now,
    updatedAt: now,
  };

  const result = await departments().insertOne(doc);
  return toDepartmentView({ ...doc, _id: result.insertedId });
}

export async function updateDepartment(
  id: string,
  input: UpdateDepartmentInput,
): Promise<DepartmentView> {
  const existing = await findDepartment(id, true);
  const update: Partial<DepartmentDoc> = { updatedAt: new Date() };

  if (input.name !== undefined) update.name = input.name.trim();
  if (input.slug !== undefined) {
    const duplicate = await departments().findOne({
      slug: input.slug,
      _id: { $ne: existing._id },
    });
    if (duplicate) {
      throw new ApiError(409, 'DEPARTMENT_EXISTS', 'A department with this slug already exists');
    }
    update.slug = input.slug;
  }
  if (input.description !== undefined) update.description = input.description?.trim() || null;
  if (input.icon !== undefined) update.icon = input.icon?.trim() || null;
  if (input.image !== undefined) update.image = input.image;
  if (input.isActive !== undefined) update.isActive = input.isActive;

  await departments().updateOne({ _id: existing._id }, { $set: update });
  return toDepartmentView({ ...existing, ...update });
}

export async function deactivateDepartment(id: string): Promise<DepartmentView> {
  const existing = await findDepartment(id, true);
  const update: Partial<DepartmentDoc> = { isActive: false, updatedAt: new Date() };
  await departments().updateOne({ _id: existing._id }, { $set: update });
  return toDepartmentView({ ...existing, ...update });
}

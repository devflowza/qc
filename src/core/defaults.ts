/**
 * Starting configuration and master data: what a fresh installation holds
 * before the QC team changes anything.
 */
import { catalogueReference, catalogueSections, familyOf } from '@/domain/catalogue';
import { COMMON_GRADES, STANDARD_DEFECTS } from '@/domain/constants';
import type { Role } from '@/domain/permissions';
import type { Settings, UserRecord } from '@/domain/types';
import { PLANT_TIME_ZONE, trimmed } from '@/domain/util';
import type { Platform, Repo } from './ports';

export const DEFAULT_SETTINGS: Settings = {
  orgName: 'Al Jazeera Steel Products',
  orgUnit: 'Medium Sections Mill',
  appTitle: 'QC Inspection System',
  timeZone: PLANT_TIME_ZONE,
  idleTimeoutMinutes: 30,
  sessionMaxHours: 12,
  passwordMinLength: 10,
  passwordRequireMixedCase: true,
  passwordRequireDigit: true,
  passwordRequireSymbol: false,
  lockoutThreshold: 5,
  lockoutMinutes: 15,
  shifts: ['A', 'B', 'C'],
  locations: ['Hot saw', 'Cooling bed', 'Cold saw', 'Straightener', 'Inspection bed', 'Bundling / dispatch'],
  instruments: [],
  reportRecordLimit: 5000,
};

export function withDefaults(stored: Partial<Settings> | null | undefined): Settings {
  return { ...DEFAULT_SETTINGS, ...(stored ?? {}) };
}

/** Fills the Section, Grade and Defect masters on first start. Safe to run again. */
export async function seedMasterData(
  repo: Repo,
  platform: Platform,
): Promise<{ sections: number; grades: number; defects: number }> {
  const at = platform.now().toISOString();
  const added = { sections: 0, grades: 0, defects: 0 };
  await repo.transaction(async (tx) => {
    if ((await tx.list('section')).length === 0) {
      for (const shape of catalogueSections()) {
        await tx.insert('section', {
          id: platform.uuid(),
          designation: shape.designation,
          family: familyOf(shape.designation, shape.tableCode),
          catalogue: shape.catalogue,
          tableCode: shape.tableCode,
          dims: shape.dims,
          reference: catalogueReference(shape),
          active: true,
          createdByName: 'System',
          createdAt: at,
          updatedAt: at,
          version: 1,
        });
        added.sections += 1;
      }
    }
    if ((await tx.list('grade')).length === 0) {
      for (const grade of COMMON_GRADES) {
        await tx.insert('grade', {
          id: platform.uuid(),
          name: grade.name,
          standard: grade.standard,
          yieldMin: grade.yieldMin,
          tensileMin: grade.tensileMin,
          tensileMax: grade.tensileMax,
          notes: grade.notes,
          active: true,
          createdAt: at,
          updatedAt: at,
          version: 1,
        });
        added.grades += 1;
      }
    }
    if ((await tx.list('defect')).length === 0) {
      for (const defect of STANDARD_DEFECTS) {
        await tx.insert('defect', {
          id: defect.id,
          name: defect.name,
          unit: defect.unit,
          category: defect.category,
          builtin: true,
          active: true,
          createdAt: at,
          updatedAt: at,
          version: 1,
        });
        added.defects += 1;
      }
    }
    if (!(await tx.loadSettings())) await tx.saveSettings(DEFAULT_SETTINGS);
  });
  return added;
}

export const initialsOf = (fullName: string): string =>
  trimmed(fullName)
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0]!.toUpperCase())
    .slice(0, 3)
    .join('');

export function newUserRecord(
  platform: Platform,
  input: { username: string; fullName: string; initials?: string; role: Role; passwordHash: string; mustChangePassword: boolean },
): UserRecord {
  const at = platform.now().toISOString();
  return {
    id: platform.uuid(),
    username: input.username.toLowerCase(),
    fullName: input.fullName,
    initials: input.initials || initialsOf(input.fullName),
    role: input.role,
    active: true,
    mustChangePassword: input.mustChangePassword,
    failedAttempts: 0,
    lockedUntil: null,
    lastLoginAt: null,
    passwordChangedAt: at,
    createdAt: at,
    updatedAt: at,
    version: 1,
    passwordHash: input.passwordHash,
  };
}

/**
 * Creates the first administrator when the system has no users at all.
 * The password must be changed at first sign-in.
 */
export async function ensureFirstAdmin(
  repo: Repo,
  platform: Platform,
  input: { username: string; password: string; fullName?: string },
): Promise<boolean> {
  if ((await repo.list('user')).length > 0) return false;
  await repo.insert(
    'user',
    newUserRecord(platform, {
      username: input.username,
      fullName: input.fullName || 'System Administrator',
      role: 'admin',
      passwordHash: await platform.hashPassword(input.password),
      mustChangePassword: true,
    }),
  );
  return true;
}

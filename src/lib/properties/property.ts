import { sanitizeContactSearch } from '@/lib/contacts/search-filter';
import type {
  Property,
  PropertyCondition,
  PropertyContactRole,
  PropertyStatus,
  PropertyType,
} from '@/types';

// These lists mirror the CHECK constraints in migration 070.
export const PROPERTY_TYPES: readonly PropertyType[] = [
  'apartment',
  'maisonette',
  'house',
  'villa',
  'land',
  'commercial',
  'other',
];
export const PROPERTY_STATUSES: readonly PropertyStatus[] = [
  'available',
  'reserved',
  'sold',
  'withdrawn',
];
export const PROPERTY_CONDITIONS: readonly PropertyCondition[] = [
  'new',
  'under_construction',
  'renovated',
  'good',
  'needs_renovation',
  'unfinished',
];
export const PROPERTY_CONTACT_ROLES: readonly PropertyContactRole[] = [
  'interested',
  'buyer',
  'owner',
];

export const PROPERTY_STATUS_CLASS: Record<PropertyStatus, string> = {
  available: 'bg-primary/15 text-primary',
  reserved: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
  sold: 'bg-red-500/15 text-red-500 dark:text-red-400',
  withdrawn: 'bg-muted text-muted-foreground',
};

/** PostgREST `or()` filter for the search box, or null when it is empty. */
export function propertySearchFilter(rawSearch: string): string | null {
  const term = sanitizeContactSearch(rawSearch).replace(/_/g, '\\_');
  if (!term) return null;
  return ['title', 'area', 'reference_code']
    .map((column) => `${column}.ilike.*${term}*`)
    .join(',');
}

/**
 * Read a typed price or size. Listings are written both ways —
 * "450.000 €" in Greek, "450,000" in English — so a separator followed
 * by groups of exactly three digits is a thousands separator, and any
 * other single separator is the decimal point. Returns null when the
 * text is not a number.
 */
export function parseAmount(raw: string): number | null {
  const text = raw.replace(/[\s€$£]/g, '');
  if (!/^\d[\d.,]*$/.test(text)) return null;
  if (/^\d+$/.test(text)) return Number(text);
  if (/^\d{1,3}(\.\d{3})+$/.test(text) || /^\d{1,3}(,\d{3})+$/.test(text)) {
    return Number(text.replace(/[.,]/g, ''));
  }
  const match =
    /^(\d+|\d{1,3}(?:,\d{3})+)\.(\d+)$/.exec(text) ??
    /^(\d+|\d{1,3}(?:\.\d{3})+),(\d+)$/.exec(text);
  return match ? Number(`${match[1].replace(/[.,]/g, '')}.${match[2]}`) : null;
}

export interface PropertyFormValues {
  title: string;
  reference_code: string;
  area: string;
  property_type: PropertyType;
  status: PropertyStatus;
  condition: PropertyCondition | '';
  price: string;
  currency: string;
  size_sqm: string;
  plot_sqm: string;
  bedrooms: string;
  bathrooms: string;
  floor: string;
  year_built: string;
  energy_class: string;
  description: string;
}

export function toFormValues(
  property: Property | null,
  defaultCurrency: string,
): PropertyFormValues {
  const text = (value: string | number | null | undefined) =>
    value === null || value === undefined ? '' : String(value);
  return {
    title: text(property?.title),
    reference_code: text(property?.reference_code),
    area: text(property?.area),
    property_type: property?.property_type ?? 'apartment',
    status: property?.status ?? 'available',
    condition: property?.condition ?? '',
    price: text(property?.price),
    currency: property?.currency ?? defaultCurrency,
    size_sqm: text(property?.size_sqm),
    plot_sqm: text(property?.plot_sqm),
    bedrooms: text(property?.bedrooms),
    bathrooms: text(property?.bathrooms),
    floor: text(property?.floor),
    year_built: text(property?.year_built),
    energy_class: text(property?.energy_class),
    description: text(property?.description),
  };
}

const NUMBER_FIELDS = {
  price: { min: 0, max: 9_999_999_999, integer: false },
  size_sqm: { min: 0.01, max: 99_999_999, integer: false },
  plot_sqm: { min: 0.01, max: 9_999_999_999, integer: false },
  bedrooms: { min: 0, max: 999, integer: true },
  bathrooms: { min: 0, max: 999, integer: true },
  year_built: { min: 1500, max: 2200, integer: true },
} as const;

export type PropertyNumberField = keyof typeof NUMBER_FIELDS;
export type PropertyPayload = Omit<
  Property,
  'id' | 'account_id' | 'user_id' | 'photos' | 'created_at' | 'updated_at'
>;

/** Turn the form into a row, or name the first field that is not valid. */
export function toPayload(
  values: PropertyFormValues,
): { payload: PropertyPayload } | { invalid: 'title' | PropertyNumberField } {
  const title = values.title.trim();
  if (!title) return { invalid: 'title' };

  const numbers = {} as Record<PropertyNumberField, number | null>;
  for (const field of Object.keys(NUMBER_FIELDS) as PropertyNumberField[]) {
    const raw = values[field].trim();
    if (!raw) {
      numbers[field] = null;
      continue;
    }
    const { min, max, integer } = NUMBER_FIELDS[field];
    const parsed = parseAmount(raw);
    if (
      parsed === null ||
      parsed < min ||
      parsed > max ||
      (integer && !Number.isInteger(parsed))
    ) {
      return { invalid: field };
    }
    numbers[field] = parsed;
  }

  return {
    payload: {
      title,
      reference_code: values.reference_code.trim() || null,
      area: values.area.trim() || null,
      property_type: values.property_type,
      status: values.status,
      condition: values.condition || null,
      currency: values.currency,
      floor: values.floor.trim() || null,
      energy_class: values.energy_class.trim() || null,
      description: values.description.trim() || null,
      ...numbers,
    },
  };
}

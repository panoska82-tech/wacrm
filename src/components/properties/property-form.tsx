'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { ImagePlus, Loader2, Star, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { CURRENCIES } from '@/lib/currency';
import {
  PROPERTY_CONDITIONS,
  PROPERTY_STATUSES,
  PROPERTY_TYPES,
  toFormValues,
  toPayload,
  type PropertyFormValues,
} from '@/lib/properties/property';
import { deletePropertyPhotos } from '@/lib/properties/photos';
import { MEDIA_MAX_BYTES_BY_KIND, uploadAccountMedia } from '@/lib/storage/upload-media';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import type { Property } from '@/types';

const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const FIELD_CLASS = 'border-border bg-muted text-foreground';
const SELECT_CLASS =
  'h-9 w-full rounded-lg border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary';

interface PropertyFormProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  property: Property | null;
  onSaved: () => void;
}

type TextField = Exclude<
  keyof PropertyFormValues,
  'property_type' | 'status' | 'condition' | 'currency' | 'description'
>;

export function PropertyForm({ open, onOpenChange, property, onSaved }: PropertyFormProps) {
  const t = useTranslations('Properties.form');
  const tType = useTranslations('Properties.types');
  const tStatus = useTranslations('Properties.statuses');
  const tCondition = useTranslations('Properties.conditions');
  const supabase = createClient();
  const { accountId, defaultCurrency } = useAuth();

  const [values, setValues] = useState(() => toFormValues(property, defaultCurrency));
  const [photos, setPhotos] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  // Photos uploaded since the sheet opened. Nothing references them
  // until the property is saved, so closing without saving removes them.
  const uploaded = useRef<string[]>([]);

  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!open) return;
    setValues(toFormValues(property, defaultCurrency));
    setPhotos(property?.photos ?? []);
    uploaded.current = [];
  }, [open, property, defaultCurrency]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const busy = uploading || saving;

  function set<K extends keyof PropertyFormValues>(key: K, value: PropertyFormValues[K]) {
    setValues((prev) => ({ ...prev, [key]: value }));
  }

  function handleOpenChange(next: boolean) {
    if (next) return onOpenChange(true);
    if (busy) return;
    deletePropertyPhotos(uploaded.current);
    uploaded.current = [];
    onOpenChange(false);
  }

  async function handleFiles(files: File[]) {
    setUploading(true);
    // One at a time: phones name every photo "image.jpg", and the stored
    // path is only made unique by the upload time.
    for (const file of files) {
      if (!PHOTO_TYPES.includes(file.type)) {
        toast.error(t('toastPhotoType', { name: file.name }));
        continue;
      }
      if (file.size > MEDIA_MAX_BYTES_BY_KIND.image) {
        toast.error(t('toastPhotoSize', { name: file.name }));
        continue;
      }
      try {
        const { mediaUrl } = await uploadAccountMedia('property-media', file);
        uploaded.current.push(mediaUrl);
        setPhotos((prev) => [...prev, mediaUrl]);
      } catch (error) {
        console.error('Failed to upload property photo:', error);
        toast.error(t('toastPhotoFailed', { name: file.name }));
      }
    }
    setUploading(false);
  }

  async function handleSave() {
    const result = toPayload(values);
    if ('invalid' in result) {
      toast.error(
        result.invalid === 'title'
          ? t('toastTitleRequired')
          : t('toastInvalid', { field: t(result.invalid) }),
      );
      return;
    }
    setSaving(true);
    const row = { ...result.payload, photos };

    let failed: boolean;
    if (property) {
      // `.select()` so a write RLS filtered out is not reported as saved.
      const { data, error } = await supabase
        .from('properties')
        .update(row)
        .eq('id', property.id)
        .select('id');
      failed = !!error || !data?.length;
    } else {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session?.user || !accountId) {
        toast.error(t('toastNotLinked'));
        setSaving(false);
        return;
      }
      const { error } = await supabase
        .from('properties')
        .insert({ ...row, user_id: session.user.id, account_id: accountId });
      failed = !!error;
    }
    setSaving(false);
    if (failed) {
      toast.error(t('toastFailedSave'));
      return;
    }

    deletePropertyPhotos(
      [...(property?.photos ?? []), ...uploaded.current].filter((url) => !photos.includes(url)),
    );
    uploaded.current = [];
    toast.success(property ? t('toastUpdated') : t('toastCreated'));
    onOpenChange(false);
    onSaved();
  }

  const field = (key: TextField, options: { placeholder?: string; numeric?: boolean } = {}) => (
    <div className="grid gap-2">
      <Label htmlFor={`property-${key}`} className="text-muted-foreground">
        {t(key)}
      </Label>
      <Input
        id={`property-${key}`}
        value={values[key]}
        onChange={(e) => set(key, e.target.value)}
        placeholder={options.placeholder}
        inputMode={options.numeric ? 'decimal' : undefined}
        className={FIELD_CLASS}
      />
    </div>
  );

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetContent
        side="right"
        className="w-full border-border bg-popover p-0 text-popover-foreground sm:max-w-lg"
      >
        <div className="flex h-full flex-col">
          <SheetHeader className="border-b border-border/50 p-4">
            <SheetTitle className="text-popover-foreground">
              {property ? t('editProperty') : t('newProperty')}
            </SheetTitle>
          </SheetHeader>

          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            {field('title', { placeholder: t('titlePlaceholder') })}

            <div className="grid grid-cols-2 gap-3">
              {field('area', { placeholder: t('areaPlaceholder') })}
              {field('reference_code')}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-2">
                <Label htmlFor="property-type" className="text-muted-foreground">
                  {t('property_type')}
                </Label>
                <select
                  id="property-type"
                  value={values.property_type}
                  onChange={(e) =>
                    set('property_type', e.target.value as PropertyFormValues['property_type'])
                  }
                  className={SELECT_CLASS}
                >
                  {PROPERTY_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {tType(type)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="property-status" className="text-muted-foreground">
                  {t('status')}
                </Label>
                <select
                  id="property-status"
                  value={values.status}
                  onChange={(e) => set('status', e.target.value as PropertyFormValues['status'])}
                  className={SELECT_CLASS}
                >
                  {PROPERTY_STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {tStatus(status)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-[1fr_110px] gap-3">
              {field('price', { placeholder: t('pricePlaceholder'), numeric: true })}
              <div className="grid gap-2">
                <Label htmlFor="property-currency" className="text-muted-foreground">
                  {t('currency')}
                </Label>
                <select
                  id="property-currency"
                  value={values.currency}
                  onChange={(e) => set('currency', e.target.value)}
                  className={SELECT_CLASS}
                >
                  {CURRENCIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              {field('size_sqm', { numeric: true })}
              {field('plot_sqm', { numeric: true })}
              {field('bedrooms', { numeric: true })}
              {field('bathrooms', { numeric: true })}
              {field('floor')}
              {field('year_built', { numeric: true })}
              {field('energy_class')}
              <div className="grid gap-2">
                <Label htmlFor="property-condition" className="text-muted-foreground">
                  {t('condition')}
                </Label>
                <select
                  id="property-condition"
                  value={values.condition}
                  onChange={(e) =>
                    set('condition', e.target.value as PropertyFormValues['condition'])
                  }
                  className={SELECT_CLASS}
                >
                  <option value="">{t('notSet')}</option>
                  {PROPERTY_CONDITIONS.map((condition) => (
                    <option key={condition} value={condition}>
                      {tCondition(condition)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid gap-2">
              <Label htmlFor="property-description" className="text-muted-foreground">
                {t('description')}
              </Label>
              <Textarea
                id="property-description"
                value={values.description}
                onChange={(e) => set('description', e.target.value)}
                className={`min-h-[120px] ${FIELD_CLASS}`}
              />
            </div>

            <div className="grid gap-2">
              <Label className="text-muted-foreground">{t('photos')}</Label>
              <p className="text-xs text-muted-foreground">{t('photosHint')}</p>
              <div className="grid grid-cols-3 gap-2">
                {photos.map((url, index) => (
                  <div
                    key={url}
                    className="relative aspect-[4/3] overflow-hidden rounded-lg border border-border bg-muted"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={url}
                      alt={t('photoAlt', { number: index + 1 })}
                      className="h-full w-full object-cover"
                    />
                    <button
                      type="button"
                      disabled={busy || index === 0}
                      onClick={() => setPhotos((prev) => [url, ...prev.filter((p) => p !== url)])}
                      aria-label={index === 0 ? t('cover') : t('makeCover')}
                      title={index === 0 ? t('cover') : t('makeCover')}
                      className="absolute left-1 top-1 rounded-full bg-black/60 p-1.5 text-white"
                    >
                      <Star className={`size-3.5 ${index === 0 ? 'fill-current' : ''}`} />
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setPhotos((prev) => prev.filter((p) => p !== url))}
                      aria-label={t('removePhoto')}
                      title={t('removePhoto')}
                      className="absolute right-1 top-1 rounded-full bg-black/60 p-1.5 text-white"
                    >
                      <X className="size-3.5" />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => fileInput.current?.click()}
                  className="flex aspect-[4/3] flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border text-xs text-muted-foreground hover:bg-muted disabled:opacity-50"
                >
                  {uploading ? (
                    <Loader2 className="size-5 animate-spin" />
                  ) : (
                    <ImagePlus className="size-5" />
                  )}
                  {uploading ? t('uploading') : t('addPhotos')}
                </button>
              </div>
              <input
                ref={fileInput}
                type="file"
                multiple
                accept={PHOTO_TYPES.join(',')}
                className="hidden"
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  e.target.value = '';
                  if (files.length > 0) void handleFiles(files);
                }}
              />
            </div>
          </div>

          <div className="flex gap-2 border-t border-border/50 bg-popover/80 p-4">
            <Button
              variant="outline"
              onClick={() => handleOpenChange(false)}
              disabled={busy}
              className="flex-1 border-border bg-transparent text-muted-foreground hover:bg-muted"
            >
              {t('cancel')}
            </Button>
            <Button
              onClick={handleSave}
              disabled={busy || !values.title.trim()}
              className="flex-1 bg-primary text-primary-foreground hover:bg-primary/90"
            >
              {saving ? t('saving') : property ? t('saveChanges') : t('createProperty')}
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

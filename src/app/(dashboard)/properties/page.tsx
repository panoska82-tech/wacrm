'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { ChevronLeft, ChevronRight, House, Loader2, Plus, Search } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useCan } from '@/hooks/use-can';
import { formatCurrency } from '@/lib/currency';
import { pageAfterRangeError, pageAfterShrink } from '@/lib/contacts/page-bounds';
import {
  PROPERTY_STATUSES,
  PROPERTY_STATUS_CLASS,
  PROPERTY_TYPES,
  propertySearchFilter,
} from '@/lib/properties/property';
import { deletePropertyPhotos } from '@/lib/properties/photos';
import { PropertyDetailView } from '@/components/properties/property-detail-view';
import { PropertyForm } from '@/components/properties/property-form';
import { Button } from '@/components/ui/button';
import { GatedButton } from '@/components/ui/gated-button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { Property } from '@/types';

const PAGE_SIZE = 25;
const SELECT_CLASS =
  'h-8 rounded-lg border border-border bg-card px-2.5 text-sm text-foreground outline-none focus:border-primary';

export default function PropertiesPage() {
  const t = useTranslations('Properties.page');
  const tType = useTranslations('Properties.types');
  const tStatus = useTranslations('Properties.statuses');
  const tGate = useTranslations('GatedButton');
  const locale = useLocale();
  const supabase = createClient();
  const canEdit = useCan('send-messages');

  const [properties, setProperties] = useState<Property[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [type, setType] = useState('');
  const [page, setPage] = useState(0);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Property | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detail, setDetail] = useState<Property | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Property | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Only the latest request may commit its rows (see contacts/page.tsx).
  const fetchSeq = useRef(0);

  const fetchProperties = useCallback(async () => {
    const seq = ++fetchSeq.current;
    setLoading(true);
    const from = page * PAGE_SIZE;
    let query = supabase
      .from('properties')
      .select('*', { count: 'exact' })
      .order('created_at', { ascending: false })
      .order('id')
      .range(from, from + PAGE_SIZE - 1);
    const filter = propertySearchFilter(search);
    if (filter) query = query.or(filter);
    if (status) query = query.eq('status', status);
    if (type) query = query.eq('property_type', type);

    const { data, count, error } = await query;
    if (seq !== fetchSeq.current) return;
    if (error) {
      const inRange = pageAfterRangeError(page, PAGE_SIZE, error);
      if (inRange !== null && inRange !== page) {
        setPage(inRange);
        return;
      }
      toast.error(t('toastFailedLoad'));
      setLoading(false);
      return;
    }
    const total = count ?? 0;
    setTotalCount(total);
    const bounded = pageAfterShrink(page, total, PAGE_SIZE);
    if (data.length === 0 && bounded !== page) {
      setPage(bounded);
      return;
    }
    setProperties(data as Property[]);
    setLoading(false);
  }, [supabase, page, search, status, type, t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void fetchProperties();
  }, [fetchProperties]);

  function openForm(property: Property | null) {
    setDetailOpen(false);
    setEditing(property);
    setFormOpen(true);
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    const { data, error } = await supabase
      .from('properties')
      .delete()
      .eq('id', deleteTarget.id)
      .select('id');
    setDeleting(false);
    if (error || !data?.length) {
      toast.error(t('toastFailedDelete'));
      return;
    }
    deletePropertyPhotos(deleteTarget.photos);
    toast.success(t('toastDeleted'));
    setDeleteTarget(null);
    setDetailOpen(false);
    void fetchProperties();
  }

  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const hasFilters = !!search.trim() || !!status || !!type;
  const totalPages = Math.ceil(totalCount / PAGE_SIZE);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground">{t('title')}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t('subtitle', { count: totalCount })}
          </p>
        </div>
        <GatedButton
          canAct={canEdit}
          gateReason={tGate('reasons.addProperties')}
          onClick={() => openForm(null)}
          className="bg-primary text-primary-foreground hover:bg-primary/90"
        >
          <Plus className="size-4" />
          {t('addProperty')}
        </GatedButton>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative w-full max-w-sm">
          <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
            placeholder={t('searchPlaceholder')}
            aria-label={t('searchPlaceholder')}
            className="border-border bg-card pl-8 text-foreground placeholder:text-muted-foreground"
          />
        </div>
        <select
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(0);
          }}
          aria-label={t('columns.status')}
          className={SELECT_CLASS}
        >
          <option value="">{t('allStatuses')}</option>
          {PROPERTY_STATUSES.map((s) => (
            <option key={s} value={s}>
              {tStatus(s)}
            </option>
          ))}
        </select>
        <select
          value={type}
          onChange={(e) => {
            setType(e.target.value);
            setPage(0);
          }}
          aria-label={t('columns.type')}
          className={SELECT_CLASS}
        >
          <option value="">{t('allTypes')}</option>
          {PROPERTY_TYPES.map((p) => (
            <option key={p} value={p}>
              {tType(p)}
            </option>
          ))}
        </select>
      </div>

      <div className="overflow-hidden rounded-lg border border-border">
        <Table>
          <TableHeader>
            <TableRow className="border-border hover:bg-transparent">
              <TableHead className="text-muted-foreground">{t('columns.property')}</TableHead>
              <TableHead className="hidden text-muted-foreground md:table-cell">
                {t('columns.type')}
              </TableHead>
              <TableHead className="hidden text-muted-foreground md:table-cell">
                {t('columns.size')}
              </TableHead>
              <TableHead className="text-muted-foreground">{t('columns.price')}</TableHead>
              <TableHead className="text-muted-foreground">{t('columns.status')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow className="border-border">
                <TableCell colSpan={5} className="py-12 text-center">
                  <Loader2 className="mx-auto size-6 animate-spin text-primary" />
                </TableCell>
              </TableRow>
            ) : properties.length === 0 ? (
              <TableRow className="border-border">
                <TableCell colSpan={5} className="py-12 text-center">
                  <House className="mx-auto size-8 text-muted-foreground" />
                  <p className="mt-2 text-sm text-muted-foreground">
                    {hasFilters ? t('noMatch') : t('empty')}
                  </p>
                </TableCell>
              </TableRow>
            ) : (
              properties.map((property) => (
                <TableRow
                  key={property.id}
                  className="cursor-pointer border-border hover:bg-muted/50"
                  onClick={() => {
                    setDetail(property);
                    setDetailOpen(true);
                  }}
                >
                  <TableCell className="max-w-0 w-full">
                    <div className="flex items-center gap-3">
                      <div className="flex h-12 w-16 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted">
                        {property.photos[0] ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={property.photos[0]}
                            alt=""
                            loading="lazy"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <House className="size-5 text-muted-foreground" />
                        )}
                      </div>
                      <div className="min-w-0">
                        {/* A real button, so keyboard users can open the row. */}
                        <button
                          type="button"
                          className="block max-w-full truncate text-left font-medium text-foreground"
                        >
                          {property.title}
                        </button>
                        <p className="truncate text-xs text-muted-foreground">
                          {[property.area, property.reference_code].filter(Boolean).join(' · ')}
                        </p>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="hidden text-sm text-muted-foreground md:table-cell">
                    {tType(property.property_type)}
                  </TableCell>
                  <TableCell className="hidden text-sm text-muted-foreground md:table-cell">
                    {property.size_sqm !== null
                      ? `${number.format(property.size_sqm)} m²`
                      : property.plot_sqm !== null
                        ? t('plotSize', { size: number.format(property.plot_sqm) })
                        : '-'}
                  </TableCell>
                  <TableCell className="text-sm font-medium text-foreground">
                    {property.price === null
                      ? t('priceOnRequest')
                      : formatCurrency(property.price, property.currency)}
                  </TableCell>
                  <TableCell>
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-medium ${PROPERTY_STATUS_CLASS[property.status]}`}
                    >
                      {tStatus(property.status)}
                    </span>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-end gap-1">
          <Button
            variant="outline"
            size="icon-sm"
            disabled={page === 0}
            onClick={() => setPage((p) => p - 1)}
            aria-label={t('previousPage')}
          >
            <ChevronLeft className="size-4" />
          </Button>
          <span className="px-2 text-xs text-muted-foreground">
            {t('pageCount', { page: page + 1, total: totalPages })}
          </span>
          <Button
            variant="outline"
            size="icon-sm"
            disabled={page >= totalPages - 1}
            onClick={() => setPage((p) => p + 1)}
            aria-label={t('nextPage')}
          >
            <ChevronRight className="size-4" />
          </Button>
        </div>
      )}

      <PropertyDetailView
        property={detail}
        open={detailOpen}
        onOpenChange={setDetailOpen}
        canEdit={canEdit}
        onEdit={openForm}
        onDelete={setDeleteTarget}
      />
      <PropertyForm
        open={formOpen}
        onOpenChange={setFormOpen}
        property={editing}
        onSaved={fetchProperties}
      />

      <Dialog
        open={!!deleteTarget}
        onOpenChange={(open) => {
          if (!open && !deleting) setDeleteTarget(null);
        }}
      >
        <DialogContent className="border-border bg-popover text-popover-foreground sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('deleteTitle')}</DialogTitle>
            <DialogDescription>
              {t('deleteDescription', { title: deleteTarget?.title ?? '' })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={deleting} onClick={() => setDeleteTarget(null)}>
              {t('cancel')}
            </Button>
            <Button variant="destructive" disabled={deleting} onClick={handleDelete}>
              {deleting && <Loader2 className="size-4 animate-spin" />}
              {t('delete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

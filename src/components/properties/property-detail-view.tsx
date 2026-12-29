'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Loader2, Pencil, Trash2, UserPlus, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { formatCurrency } from '@/lib/currency';
import { contactSearchFilter } from '@/lib/contacts/search-filter';
import { CONTACT_PICKER_LIMIT } from '@/lib/contacts/contact-picker';
import { PROPERTY_CONTACT_ROLES, PROPERTY_STATUS_CLASS } from '@/lib/properties/property';
import { contactHandle } from '@/lib/whatsapp/wa-identity';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import type { Contact, Deal, Property, PropertyContact, PropertyContactRole } from '@/types';

const SELECT_CLASS =
  'h-8 rounded-lg border border-border bg-muted px-2 text-sm text-foreground outline-none focus:border-primary disabled:opacity-60';

interface PropertyDetailViewProps {
  property: Property | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canEdit: boolean;
  onEdit: (property: Property) => void;
  onDelete: (property: Property) => void;
}

export function PropertyDetailView({
  property,
  open,
  onOpenChange,
  canEdit,
  onEdit,
  onDelete,
}: PropertyDetailViewProps) {
  const t = useTranslations('Properties.detail');
  const tForm = useTranslations('Properties.form');
  const tType = useTranslations('Properties.types');
  const tStatus = useTranslations('Properties.statuses');
  const tCondition = useTranslations('Properties.conditions');
  const tRole = useTranslations('Properties.roles');
  const locale = useLocale();
  const supabase = createClient();
  const { accountId } = useAuth();
  const propertyId = property?.id;

  const [links, setLinks] = useState<PropertyContact[]>([]);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [loading, setLoading] = useState(false);
  const [photoIndex, setPhotoIndex] = useState(0);

  const [search, setSearch] = useState('');
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [contactId, setContactId] = useState('');
  const [role, setRole] = useState<PropertyContactRole>('interested');
  const [savingLink, setSavingLink] = useState(false);
  const loadSeq = useRef(0);
  const searchSeq = useRef(0);

  const loadLinks = useCallback(async () => {
    if (!propertyId) return;
    const seq = ++loadSeq.current;
    const [linksRes, dealsRes] = await Promise.all([
      supabase
        .from('property_contacts')
        .select('*, contact:contacts(*)')
        .eq('property_id', propertyId)
        .order('created_at'),
      supabase
        .from('deals')
        .select('*, stage:pipeline_stages(*), contact:contacts(*)')
        .eq('property_id', propertyId)
        .order('created_at', { ascending: false }),
    ]);
    if (seq !== loadSeq.current) return;
    if (linksRes.error || dealsRes.error) toast.error(t('toastFailedLoad'));
    setLinks((linksRes.data ?? []) as PropertyContact[]);
    setDeals((dealsRes.data ?? []) as Deal[]);
    setLoading(false);
  }, [propertyId, supabase, t]);

  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!open || !propertyId) return;
    setLinks([]);
    setDeals([]);
    setLoading(true);
    setPhotoIndex(0);
    setSearch('');
    setContactId('');
    setRole('interested');
    void loadLinks();
  }, [open, propertyId, loadLinks]);
  /* eslint-enable react-hooks/set-state-in-effect */

  useEffect(() => {
    if (!open || !canEdit || !accountId) return;
    const seq = ++searchSeq.current;
    const timer = setTimeout(
      async () => {
        let query = supabase
          .from('contacts')
          .select('*')
          .eq('account_id', accountId)
          .order('name')
          .limit(CONTACT_PICKER_LIMIT);
        const filter = contactSearchFilter(search);
        if (filter) query = query.or(filter);
        const { data, error } = await query;
        if (seq !== searchSeq.current || error) return;
        const found = (data ?? []) as Contact[];
        setContacts(found);
        // Never leave a contact selected that the list no longer shows.
        setContactId((prev) => (found.some((c) => c.id === prev) ? prev : ''));
      },
      search ? 250 : 0,
    );
    return () => clearTimeout(timer);
  }, [open, canEdit, accountId, search, supabase]);

  async function addLink() {
    if (!propertyId || !accountId || !contactId) return;
    setSavingLink(true);
    const { error } = await supabase
      .from('property_contacts')
      .insert({ account_id: accountId, property_id: propertyId, contact_id: contactId, role });
    setSavingLink(false);
    if (error) {
      toast.error(t('toastFailedLink'));
      return;
    }
    setContactId('');
    setSearch('');
    toast.success(t('toastLinked'));
    void loadLinks();
  }

  async function changeRole(link: PropertyContact, next: PropertyContactRole) {
    const { error } = await supabase
      .from('property_contacts')
      .update({ role: next })
      .eq('id', link.id);
    if (error) toast.error(t('toastFailedLink'));
    void loadLinks();
  }

  async function removeLink(link: PropertyContact) {
    const { error } = await supabase.from('property_contacts').delete().eq('id', link.id);
    if (error) toast.error(t('toastFailedLink'));
    void loadLinks();
  }

  if (!property) return null;

  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const sqm = (value: number | null) => (value === null ? null : `${number.format(value)} m²`);
  const facts: [string, string | number | null][] = [
    [tForm('property_type'), tType(property.property_type)],
    [tForm('area'), property.area],
    [tForm('size_sqm'), sqm(property.size_sqm)],
    [tForm('plot_sqm'), sqm(property.plot_sqm)],
    [tForm('bedrooms'), property.bedrooms],
    [tForm('bathrooms'), property.bathrooms],
    [tForm('floor'), property.floor],
    [tForm('year_built'), property.year_built],
    [tForm('energy_class'), property.energy_class],
    [tForm('condition'), property.condition && tCondition(property.condition)],
    [tForm('reference_code'), property.reference_code],
  ];
  const contactName = (contact?: Contact) =>
    contact ? contact.name || contactHandle(contact) : t('unknownContact');
  const linkable = contacts.filter((c) => !links.some((link) => link.contact_id === c.id));
  const photo = property.photos[photoIndex] ?? property.photos[0];

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full border-border bg-popover p-0 text-popover-foreground sm:max-w-lg"
      >
        <div className="flex h-full flex-col">
          <SheetHeader className="border-b border-border/50 p-4 pr-12">
            <SheetTitle className="text-popover-foreground">{property.title}</SheetTitle>
            <SheetDescription className="flex flex-wrap items-center gap-2">
              <span className="text-base font-semibold text-foreground">
                {property.price === null
                  ? t('priceOnRequest')
                  : formatCurrency(property.price, property.currency)}
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-xs font-medium ${PROPERTY_STATUS_CLASS[property.status]}`}
              >
                {tStatus(property.status)}
              </span>
            </SheetDescription>
          </SheetHeader>

          <div className="flex-1 space-y-6 overflow-y-auto p-4">
            {photo && (
              <div className="space-y-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={photo}
                  alt={property.title}
                  className="aspect-[4/3] w-full rounded-lg bg-muted object-contain"
                />
                {property.photos.length > 1 && (
                  <div className="flex gap-2 overflow-x-auto pb-1">
                    {property.photos.map((url, index) => (
                      <button
                        key={url}
                        type="button"
                        onClick={() => setPhotoIndex(index)}
                        aria-label={tForm('photoAlt', { number: index + 1 })}
                        aria-pressed={url === photo}
                        className={`h-14 w-20 shrink-0 overflow-hidden rounded-md border-2 ${
                          url === photo ? 'border-primary' : 'border-transparent'
                        }`}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={url}
                          alt=""
                          loading="lazy"
                          className="h-full w-full object-cover"
                        />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
              {facts
                .filter(([, value]) => value !== null && value !== '')
                .map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-xs text-muted-foreground">{label}</dt>
                    <dd className="break-words text-sm text-foreground">{value}</dd>
                  </div>
                ))}
            </dl>

            {property.description && (
              <p className="whitespace-pre-wrap text-sm text-foreground">{property.description}</p>
            )}

            <section className="space-y-3">
              <h3 className="text-sm font-semibold text-foreground">{t('people')}</h3>
              {loading ? (
                <Loader2 className="size-5 animate-spin text-primary" />
              ) : links.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('noPeople')}</p>
              ) : (
                <ul className="space-y-2">
                  {links.map((link) => (
                    <li
                      key={link.id}
                      className="flex items-center gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2"
                    >
                      <span className="min-w-0 flex-1 truncate text-sm text-foreground">
                        {contactName(link.contact)}
                      </span>
                      <select
                        value={link.role}
                        disabled={!canEdit}
                        aria-label={t('roleFor', { name: contactName(link.contact) })}
                        onChange={(e) =>
                          void changeRole(link, e.target.value as PropertyContactRole)
                        }
                        className={SELECT_CLASS}
                      >
                        {PROPERTY_CONTACT_ROLES.map((r) => (
                          <option key={r} value={r}>
                            {tRole(r)}
                          </option>
                        ))}
                      </select>
                      {canEdit && (
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => void removeLink(link)}
                          aria-label={t('unlink', { name: contactName(link.contact) })}
                          className="text-muted-foreground hover:text-red-400"
                        >
                          <X className="size-4" />
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}

              {canEdit && (
                <div className="space-y-2 rounded-lg border border-dashed border-border p-3">
                  <Input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={t('searchContacts')}
                    aria-label={t('searchContacts')}
                    className="border-border bg-muted text-foreground"
                  />
                  <div className="flex gap-2">
                    <select
                      value={contactId}
                      onChange={(e) => setContactId(e.target.value)}
                      aria-label={t('selectContact')}
                      className={`min-w-0 flex-1 ${SELECT_CLASS}`}
                    >
                      <option value="">{t('selectContact')}</option>
                      {linkable.map((c) => (
                        <option key={c.id} value={c.id}>
                          {contactName(c)}
                        </option>
                      ))}
                    </select>
                    <select
                      value={role}
                      onChange={(e) => setRole(e.target.value as PropertyContactRole)}
                      aria-label={t('role')}
                      className={SELECT_CLASS}
                    >
                      {PROPERTY_CONTACT_ROLES.map((r) => (
                        <option key={r} value={r}>
                          {tRole(r)}
                        </option>
                      ))}
                    </select>
                    <Button size="sm" onClick={addLink} disabled={!contactId || savingLink}>
                      {savingLink ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <UserPlus className="size-4" />
                      )}
                      {t('link')}
                    </Button>
                  </div>
                </div>
              )}
            </section>

            <section className="space-y-3">
              <h3 className="text-sm font-semibold text-foreground">{t('deals')}</h3>
              {loading ? (
                <Loader2 className="size-5 animate-spin text-primary" />
              ) : deals.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('noDeals')}</p>
              ) : (
                <ul className="space-y-2">
                  {deals.map((deal) => (
                    <li
                      key={deal.id}
                      className="rounded-lg border border-border bg-muted/50 px-3 py-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-sm font-medium text-foreground">{deal.title}</span>
                        {deal.stage && (
                          <span
                            className="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium"
                            style={{
                              backgroundColor: `${deal.stage.color}20`,
                              color: deal.stage.color,
                            }}
                          >
                            {deal.stage.name}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex justify-between gap-2 text-xs text-muted-foreground">
                        <span className="truncate">{contactName(deal.contact ?? undefined)}</span>
                        <span>{formatCurrency(deal.value, deal.currency)}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          {canEdit && (
            <div className="flex gap-2 border-t border-border/50 bg-popover/80 p-4">
              <Button
                variant="outline"
                onClick={() => onDelete(property)}
                className="border-border bg-transparent text-red-500 hover:bg-red-500/10"
              >
                <Trash2 className="size-4" />
                {t('delete')}
              </Button>
              <Button onClick={() => onEdit(property)} className="flex-1">
                <Pencil className="size-4" />
                {t('edit')}
              </Button>
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

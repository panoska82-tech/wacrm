'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { withSelectedContact as withSelected } from '@/lib/contacts/contact-picker';
import { propertySearchFilter } from '@/lib/properties/property';
import { Input } from '@/components/ui/input';
import type { Property } from '@/types';

const LIMIT = 50;
const COLUMNS = 'id, title, reference_code, price, currency';

type Option = Pick<Property, 'id' | 'title' | 'reference_code'> &
  Partial<Pick<Property, 'price' | 'currency'>>;
export type PickedProperty = Pick<
  Property,
  'id' | 'title' | 'reference_code' | 'price' | 'currency'
>;

interface PropertySelectProps {
  /** Only query while the surrounding form is open. */
  active: boolean;
  value: string;
  /** The saved choice, so it stays listed even when the search hides it. */
  selected: Option | null;
  onChange: (property: PickedProperty | null) => void;
}

export function PropertySelect({ active, value, selected, onChange }: PropertySelectProps) {
  const t = useTranslations('Properties.select');
  const supabase = createClient();
  const { accountId } = useAuth();
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<PickedProperty[]>([]);
  const [picked, setPicked] = useState<PickedProperty | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    if (!active || !accountId) return;
    const current = ++seq.current;
    const timer = setTimeout(
      async () => {
        let query = supabase
          .from('properties')
          .select(COLUMNS)
          .eq('account_id', accountId)
          .order('title')
          .limit(LIMIT);
        const filter = propertySearchFilter(search);
        if (filter) query = query.or(filter);
        const { data, error } = await query;
        if (current !== seq.current || error) return;
        setResults((data ?? []) as PickedProperty[]);
      },
      search ? 250 : 0,
    );
    return () => clearTimeout(timer);
  }, [active, accountId, search, supabase]);

  const current = [picked, selected].find((p) => p?.id === value) ?? null;
  const options = withSelected<Option>(results, current);

  return (
    <>
      <Input
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder={t('search')}
        aria-label={t('search')}
        className="border-border bg-muted text-foreground"
      />
      <select
        value={value}
        aria-label={t('choose')}
        onChange={(e) => {
          const next = results.find((p) => p.id === e.target.value) ?? null;
          setPicked(next);
          onChange(next);
        }}
        className="h-9 w-full rounded-lg border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary"
      >
        <option value="">{t('none')}</option>
        {options.map((p) => (
          <option key={p.id} value={p.id}>
            {p.reference_code ? `${p.reference_code} · ${p.title}` : p.title}
          </option>
        ))}
      </select>
    </>
  );
}

'use client';

import { useCallback, useEffect, useState } from 'react';
import type { MenuCategoryView, MenuItemView } from '@dineflow/shared';
import { Button, Empty, ErrorNote, Field, Input, Modal, Panel, Pill, Select, Textarea, Toggle } from '../../../components/ui';
import { api, errorMessage } from '../../../lib/api';
import { money, rupeesInput, toRupeesField } from '../../../lib/format';

interface OptionRow {
  groupName: string;
  name: string;
  price: string;
}

export default function MenuPage() {
  const [menu, setMenu] = useState<MenuCategoryView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editingItem, setEditingItem] = useState<MenuItemView | 'new' | null>(null);
  const [editingCat, setEditingCat] = useState<MenuCategoryView | 'new' | null>(null);

  const load = useCallback(() => {
    api<MenuCategoryView[]>('/menu').then(setMenu).catch((e) => setError(errorMessage(e)));
  }, []);
  useEffect(load, [load]);

  async function quick(item: MenuItemView, patch: Partial<Pick<MenuItemView, 'isAvailable' | 'isFeatured'>>) {
    try {
      if ('isAvailable' in patch) await api(`/menu/items/${item.id}/availability`, 'PATCH', { isAvailable: patch.isAvailable });
      else await api(`/menu/items/${item.id}`, 'PATCH', patch);
      load();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  if (!menu) return <p className="text-muted">Loading menu…</p>;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-bold">Menu</h1>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => setEditingCat('new')}>Add category</Button>
          <Button onClick={() => setEditingItem('new')} disabled={menu.length === 0}>Add item</Button>
        </div>
      </div>
      <ErrorNote message={error} />
      {menu.length === 0 && <Empty title="Start with a category">For example Starters, BBQ, Drinks. Then add items to it.</Empty>}

      {menu.map((c) => (
        <Panel
          key={c.id}
          title={<span>{c.name} {!c.isActive && <Pill>Hidden</Pill>}</span>}
          actions={<Button size="sm" variant="ghost" onClick={() => setEditingCat(c)}>Edit</Button>}
        >
          {c.items.length === 0 ? (
            <p className="text-muted">No items in this category yet.</p>
          ) : (
            <ul className="divide-y divide-line">
              {c.items.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center gap-3 py-2.5">
                  {i.imageUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={i.imageUrl} alt="" className="size-12 rounded-md object-cover" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">
                      {i.name} {i.isFeatured && <Pill tone="accent">Favourite</Pill>} {!i.isAvailable && <Pill tone="chili">Sold out</Pill>}
                    </p>
                    <p className="text-sm text-muted">
                      {money(i.price)}{i.options.length > 0 && `, ${i.options.length} add-on${i.options.length > 1 ? 's' : ''}`}
                    </p>
                  </div>
                  <Button size="sm" variant="ghost" onClick={() => quick(i, { isAvailable: !i.isAvailable })}>
                    {i.isAvailable ? 'Mark sold out' : 'Back in stock'}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => quick(i, { isFeatured: !i.isFeatured })}>
                    {i.isFeatured ? 'Unfeature' : 'Feature'}
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => setEditingItem(i)}>Edit</Button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      ))}

      <Modal open={!!editingCat} onClose={() => setEditingCat(null)} title={editingCat === 'new' ? 'New category' : 'Edit category'}>
        {editingCat && <CategoryForm cat={editingCat === 'new' ? null : editingCat} onDone={() => { setEditingCat(null); load(); }} />}
      </Modal>
      <Modal open={!!editingItem} onClose={() => setEditingItem(null)} title={editingItem === 'new' ? 'New item' : 'Edit item'}>
        {editingItem && (
          <ItemForm item={editingItem === 'new' ? null : editingItem} categories={menu} onDone={() => { setEditingItem(null); load(); }} />
        )}
      </Modal>
    </div>
  );
}

function CategoryForm({ cat, onDone }: { cat: MenuCategoryView | null; onDone: () => void }) {
  const [name, setName] = useState(cat?.name ?? '');
  const [sortOrder, setSortOrder] = useState(String(cat?.sortOrder ?? 0));
  const [isActive, setIsActive] = useState(cat?.isActive ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    setBusy(true);
    setError(null);
    try {
      const body = { name, sortOrder: Number(sortOrder) || 0, isActive };
      if (cat) await api(`/menu/categories/${cat.id}`, 'PATCH', body);
      else await api('/menu/categories', 'POST', body);
      onDone();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }
  async function remove() {
    if (!cat || !window.confirm(`Delete "${cat.name}"?`)) return;
    try {
      await api(`/menu/categories/${cat.id}`, 'DELETE');
      onDone();
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  return (
    <div className="space-y-3">
      <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Position" hint="Lower numbers show first"><Input type="number" value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} /></Field>
      <Toggle label="Show on the menu" checked={isActive} onChange={setIsActive} />
      <ErrorNote message={error} />
      <div className="flex justify-between">
        {cat ? <Button variant="ghost" className="text-chili" onClick={remove}>Delete</Button> : <span />}
        <Button busy={busy} disabled={!name.trim()} onClick={save}>Save category</Button>
      </div>
    </div>
  );
}

function ItemForm({ item, categories, onDone }: { item: MenuItemView | null; categories: MenuCategoryView[]; onDone: () => void }) {
  const [categoryId, setCategoryId] = useState(item?.categoryId ?? categories[0]?.id ?? '');
  const [name, setName] = useState(item?.name ?? '');
  const [description, setDescription] = useState(item?.description ?? '');
  const [price, setPrice] = useState(toRupeesField(item?.price));
  const [imageUrl, setImageUrl] = useState(item?.imageUrl ?? '');
  const [isFeatured, setIsFeatured] = useState(item?.isFeatured ?? false);
  const [isAvailable, setIsAvailable] = useState(item?.isAvailable ?? true);
  const [options, setOptions] = useState<OptionRow[]>(
    item?.options.map((o) => ({ groupName: o.groupName, name: o.name, price: toRupeesField(o.priceDelta) })) ?? [],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pricePaisa = rupeesInput(price);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const body = {
        categoryId, name, description: description || null, price: pricePaisa, imageUrl: imageUrl || null, isFeatured, isAvailable,
        options: options
          .filter((o) => o.name.trim())
          .map((o) => ({ groupName: o.groupName.trim() || 'Extras', name: o.name.trim(), priceDelta: rupeesInput(o.price) ?? 0 })),
      };
      if (item) await api(`/menu/items/${item.id}`, 'PATCH', body);
      else await api('/menu/items', 'POST', body);
      onDone();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }
  async function remove() {
    if (!item || !window.confirm(`Remove "${item.name}" from the menu?`)) return;
    try {
      await api(`/menu/items/${item.id}`, 'DELETE');
      onDone();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <div className="space-y-3">
      <Field label="Category">
        <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
      </Field>
      <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Description (optional)"><Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Price (Rs)"><Input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
        <Field label="Photo link (optional)" hint="https://…"><Input value={imageUrl} onChange={(e) => setImageUrl(e.target.value)} /></Field>
      </div>
      <Toggle label="Show as a house favourite" checked={isFeatured} onChange={setIsFeatured} />
      <Toggle label="Available now" checked={isAvailable} onChange={setIsAvailable} />

      <fieldset className="rounded-lg border border-line p-3">
        <legend className="px-1 font-semibold">Add-ons and sizes</legend>
        <div className="space-y-2">
          {options.map((o, idx) => (
            <div key={idx} className="grid grid-cols-[1fr_1.4fr_0.8fr_auto] gap-2">
              <Input aria-label="Group" placeholder="Group, e.g. Size" value={o.groupName} onChange={(e) => setOptions((list) => list.map((x, i) => (i === idx ? { ...x, groupName: e.target.value } : x)))} />
              <Input aria-label="Option" placeholder="e.g. Full" value={o.name} onChange={(e) => setOptions((list) => list.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))} />
              <Input aria-label="Extra price (Rs)" placeholder="+Rs" inputMode="decimal" value={o.price} onChange={(e) => setOptions((list) => list.map((x, i) => (i === idx ? { ...x, price: e.target.value } : x)))} />
              <Button variant="ghost" aria-label="Remove add-on" onClick={() => setOptions((list) => list.filter((_, i) => i !== idx))}>×</Button>
            </div>
          ))}
        </div>
        <Button size="sm" variant="secondary" className="mt-2" onClick={() => setOptions((l) => [...l, { groupName: l.at(-1)?.groupName ?? 'Extras', name: '', price: '' }])}>
          Add an add-on
        </Button>
      </fieldset>

      <ErrorNote message={error} />
      <div className="flex justify-between">
        {item ? <Button variant="ghost" className="text-chili" onClick={remove}>Remove item</Button> : <span />}
        <Button busy={busy} disabled={!name.trim() || pricePaisa === null || !categoryId} onClick={save}>Save item</Button>
      </div>
    </div>
  );
}

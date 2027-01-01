import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { sb } from './supabase.js';
import { capFirst, capName, isNetworkError, normPhone, uuid } from './format.js';

const ShopCtx = createContext(null);
export const useShop = () => useContext(ShopCtx);

const EMPTY = { shop: null, products: [], customers: [], prospects: [], staff: [], sales: [], moves: [], payments: [] };

async function q(promise) {
  const { data, error } = await promise;
  if (error) throw error;
  return data;
}

function saleExtras(x = {}) {
  return {
    p_due_date: x.dueDate || null,
    p_deposit: x.deposit || 0,
    p_delivery: !!x.delivery,
    p_delivery_zone: x.zone || '',
    p_delivery_address: x.address || '',
    // envoyé seulement s'il y a une remise
    ...(x.discount > 0 ? { p_discount: Math.round(x.discount) } : {}),
    // envoyé seulement s'il y a des frais de livraison
    ...(x.deliveryFee > 0 ? { p_delivery_fee: Math.round(x.deliveryFee) } : {}),
    // envoyé seulement si le chef d'entreprise a changé la date de la vente
    ...(x.saleDate ? { p_sale_date: x.saleDate } : {}),
  };
}

async function fetchAllSales() {
  const out = [];
  const size = 1000;
  for (let from = 0; ; from += size) {
    const rows = await q(
      sb.from('sales').select('*, sale_items(*)').order('created_at', { ascending: false }).range(from, from + size - 1),
    );
    out.push(...rows);
    if (rows.length < size) break;
  }
  return out;
}

// Stock par vendeur : chacun voit SON stock (p.stock) ; le chef voit aussi celui de toute l'équipe (p.holders)
const PRODUCT_COLS = 'id, shop_id, name, price, barcode, photo, low_stock, archived, created_at, updated_at, kind, duration_min, category';
async function loadProducts(me) {
  const view = await sb.rpc('stock_view');
  if (view.error) {
    // base pas encore mise à jour : ancien fonctionnement (un seul stock)
    return q(sb.from('products').select('*').eq('archived', false).order('name'));
  }
  const rows = view.data || [];
  const products = await q(sb.from('products').select(PRODUCT_COLS).eq('archived', false).order('name'));
  const mine = me && me.role === 'staff' ? me.staffId : null;
  const by = {};
  rows.forEach((r) => { (by[r.product_id] = by[r.product_id] || []).push(r); });
  return products.map((p) => {
    const list = by[p.id] || [];
    const unlimited = list.some((r) => r.unlimited);
    const own = list.find((r) => (r.staff_id || null) === mine && !r.unlimited);
    const chef = list.find((r) => !r.staff_id && !r.unlimited);
    const shared = !!(chef && chef.shared);
    const holders = unlimited ? [] : list.filter((r) => !r.unlimited).map((r) => ({ staff_id: r.staff_id || null, name: r.holder, qty: r.qty }));
    // vendeur : il peut vendre son stock + le stock que le chef partage + celui des collègues qui partagent avec lui
    // chef : son stock + celui que des collaborateurs partagent avec lui
    const ownQty = mine ? (own ? own.qty : 0) : (chef ? chef.qty : 0);
    const chefQty = mine && shared ? Math.max(0, chef.qty) : 0;
    const team = list.filter((r) => r.staff_id && r.staff_id !== mine && r.shared && !r.unlimited);
    const teamQty = team.reduce((a, r) => a + Math.max(0, r.qty), 0);
    return {
      ...p, stock: unlimited ? null : ownQty + chefQty + teamQty, own_stock: ownQty, chef_stock: chefQty,
      team_stock: teamQty, team_from: team.filter((r) => r.qty > 0).map((r) => r.holder), shared, holders,
    };
  });
}

export function ShopProvider({ user, children }) {
  const cacheKey = 'yak2_cache_' + user.id;
  const pendingKey = 'yak2_pending_' + user.id;

  const [data, setData] = useState(() => {
    try {
      return { ...EMPTY, ...(JSON.parse(localStorage.getItem(cacheKey)) || {}) };
    } catch {
      return EMPTY;
    }
  });
  const meRef = useRef(null);
  meRef.current = data && data.me;
  const [loaded, setLoaded] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [sync, setSync] = useState('syncing'); // ok | syncing | offline | error
  const [pending, setPending] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(pendingKey)) || [];
    } catch {
      return [];
    }
  });
  const pendingRef = useRef(pending);
  const stateRef = useRef(EMPTY);
  stateRef.current = data;
  const loadingRef = useRef(null);

  const savePending = useCallback(
    (list) => {
      pendingRef.current = list;
      setPending(list);
      try {
        localStorage.setItem(pendingKey, JSON.stringify(list));
      } catch {}
    },
    [pendingKey],
  );

  const reload = useCallback(async () => {
    if (loadingRef.current) return loadingRef.current;
    const run = (async () => {
      setSync('syncing');
      try {
        // Chef d'entreprise ou employé ? (si la mise à jour « équipe » n'est pas encore installée : chef)
        let ctx = { role: 'owner', shop_id: user.id };
        try {
          const c = await q(sb.rpc('my_context'));
          if (c && c.role) ctx = c;
        } catch (e) {
          if (isNetworkError(e)) throw e;
        }
        if (ctx.role === 'disabled') {
          setData((d) => ({ ...d, me: { role: 'disabled' } }));
          return;
        }
        const shopId = ctx.shop_id || user.id;
        const me = { role: ctx.role, shopId, staffId: ctx.staff_id || null, staffName: ctx.staff_name || null };
        let shop = await q(sb.from('shops').select('*').eq('user_id', shopId).maybeSingle());
        if (!shop && me.role === 'staff') throw new Error("La boutique de votre employeur est introuvable.");
        if (!shop) {
          shop = await q(
            sb
              .from('shops')
              .insert({
                user_id: user.id,
                company: (user.user_metadata && user.user_metadata.company) || '',
                // « Ce que je vends », choisi à la création du compte (modifiable dans les Réglages)
                ...(user.user_metadata && user.user_metadata.activity && user.user_metadata.activity !== 'products'
                  ? { sells_services: true, services_only: user.user_metadata.activity === 'services' } : {}),
              })
              .select()
              .single(),
          );
        }
        const [products, customers, prospects, staff, sales, moves, payments] = await Promise.all([
          loadProducts(me),
          q(sb.from('customers').select('*').order('created_at')),
          q(sb.from('prospects').select('*').order('created_at')),
          q(sb.from('staff').select('*').order('created_at')).then((rows) => rows.map(({ pin_hash, ...r }) => r)),
          fetchAllSales(),
          q(sb.from('stock_moves').select('*').order('id', { ascending: false }).limit(30)),
          q(sb.from('payments').select('*').order('created_at', { ascending: false }).limit(2000)).catch(() => []),
        ]);
        const next = { shop, products, customers, prospects, staff, sales, moves, payments, me };
        setData(next);
        try {
          localStorage.setItem(cacheKey, JSON.stringify(next));
        } catch {}
        setSync(pendingRef.current.length ? 'offline' : 'ok');
      } catch (e) {
        setSync(isNetworkError(e) ? 'offline' : 'error');
        console.error(e);
      } finally {
        setLoaded(true);
        loadingRef.current = null;
      }
    })();
    loadingRef.current = run;
    return run;
  }, [user.id, user.user_metadata, cacheKey]);

  // Envoie les ventes enregistrées hors ligne
  const flushPending = useCallback(async () => {
    const list = pendingRef.current;
    if (!list.length) return;
    let changed = false;
    const keep = [];
    for (const p of list) {
      try {
        await q(
          sb.rpc('create_sale', {
            p_items: p.items.map((i) => ({ product_id: i.product_id, qty: i.qty })),
            p_customer_name: p.customer_name,
            p_customer_phone: p.customer_phone || null,
            p_payment: p.payment_method,
            p_staff_id: p.staff_id || null,
            p_client_ref: p.client_ref,
            ...saleExtras(p.extras),
          }),
        );
        changed = true;
      } catch (e) {
        if (isNetworkError(e)) keep.push(p);
        else keep.push({ ...p, error: e.message || 'Refusée' });
        if (!isNetworkError(e)) changed = true;
      }
    }
    savePending(keep);
    if (changed) reload();
  }, [reload, savePending]);

  useEffect(() => {
    // Espace Admin : seulement si la base confirme que ce compte est administrateur
    sb.rpc('is_admin').then(({ data }) => setIsAdmin(data === true), () => setIsAdmin(false));
  }, [user.id]);

  useEffect(() => {
    reload().then(flushPending);
    const onFocus = () => {
      if (document.visibilityState === 'visible') reload().then(flushPending);
    };
    const onOnline = () => flushPending().then(reload);
    document.addEventListener('visibilitychange', onFocus);
    window.addEventListener('online', onOnline);
    const offline = () => setSync('offline');
    window.addEventListener('offline', offline);

    // Mises à jour en direct quand un autre téléphone vend ou modifie un produit
    let timer = null;
    const bump = () => {
      clearTimeout(timer);
      timer = setTimeout(reload, 800);
    };
    const channel = sb
      .channel('shop-' + user.id)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'sales' }, bump)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'products' }, bump)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'customers' }, bump)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'prospects' }, bump)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'payments' }, bump)
      .subscribe();
    // Filet de sécurité : rafraîchit toutes les 60 s si l'app est ouverte
    const poll = setInterval(() => {
      if (document.visibilityState === 'visible') reload().then(flushPending);
    }, 30000);

    return () => {
      document.removeEventListener('visibilitychange', onFocus);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', offline);
      clearInterval(poll);
      clearTimeout(timer);
      sb.removeChannel(channel);
    };
  }, [reload, flushPending, user.id]);

  // ---------- actions ----------
  const after = useCallback(
    async (fn) => {
      const r = await fn();
      reload();
      return r;
    },
    [reload],
  );

  const actions = useMemo(
    () => ({
      reload,
      async createSale({ items, customerName: rawName, customerPhone, payment, staff, extras: rawExtras = {} }) {
        const customerName = /^client( de passage)?$/i.test(rawName.trim()) ? (rawName.trim().length > 6 ? 'Client de passage' : 'Client') : capName(rawName);
        const extras = { ...rawExtras, zone: capFirst(rawExtras.zone), address: capFirst(rawExtras.address) };
        const client_ref = uuid();
        const args = {
          p_items: items.map((i) => ({ product_id: i.product_id, qty: i.qty })),
          p_customer_name: customerName,
          p_customer_phone: customerPhone || null,
          p_payment: payment,
          p_staff_id: staff ? staff.id : null,
          p_client_ref: client_ref,
          ...saleExtras(extras),
        };
        try {
          const sale = await q(sb.rpc('create_sale', args));
          reload();
          return sale;
        } catch (e) {
          if (!isNetworkError(e)) throw e;
          // Hors ligne : la vente est gardée sur le téléphone et envoyée au retour du réseau
          const total = items.reduce((s, i) => s + i.unit_price * i.qty, 0) - (extras.discount || 0) + (extras.deliveryFee || 0);
          const p = {
            pending: true,
            client_ref,
            id: client_ref,
            number: null,
            created_at: extras.saleDate ? new Date(extras.saleDate + 'T' + new Date().toTimeString().slice(0, 8)).toISOString() : new Date().toISOString(),
            entered_at: new Date().toISOString(),
            date_changed: !!extras.saleDate,
            customer_name: customerName,
            customer_phone: normPhone(customerPhone) || null,
            staff_id: staff ? staff.id : null,
            staff_name: staff ? staff.name : null,
            payment_method: payment,
            status: 'paid',
            total,
            discount: extras.discount || 0,
            delivery_fee: extras.deliveryFee || 0,
            amount_paid: payment === 'credit' ? extras.deposit || 0 : total,
            due_date: payment === 'credit' ? extras.dueDate || null : null,
            delivery_status: extras.delivery ? 'validee' : null,
            delivery_zone: extras.delivery ? extras.zone || '' : '',
            extras,
            items,
            sale_items: items.map((i) => ({ ...i, line_total: i.unit_price * i.qty })),
          };
          savePending([...pendingRef.current, p]);
          setSync('offline');
          return p;
        }
      },
      dropPending(ref) {
        savePending(pendingRef.current.filter((p) => p.client_ref !== ref));
      },
      retryPending: () => flushPending(),
      cancelSale: (id) => after(() => q(sb.rpc('cancel_sale', { p_sale_id: id }))),
      addGoodwill: (id, amount, note) => after(() => q(sb.rpc('add_goodwill', { p_sale_id: id, p_amount: amount, p_note: note || '' }))),
      cancelSaleItems: (id, items) => after(() => q(sb.rpc('cancel_sale_items', { p_sale_id: id, p_items: items }))),
      recordPayment: (customerId, amount, method) =>
        after(() => q(sb.rpc('record_payment', { p_customer_id: customerId, p_amount: amount, p_method: method }))),
      setDelivery: (saleId, status) => after(() => q(sb.rpc('set_delivery_status', { p_sale_id: saleId, p_status: status }))),
      addProduct: (p) =>
        after(async () => {
          const row = await q(
            sb.from('products').insert({
              name: p.name,
              price: p.price,
              barcode: p.barcode || null,
              photo: p.photo || null,
              stock: p.kind === 'service' ? null : p.stock,
              ...(p.kind === 'service' ? { kind: 'service', duration_min: p.duration_min || null } : {}),
              ...(p.kind !== 'service' && p.category ? { category: p.category } : {}),
            }).select('id').single(),
          );
          // un vendeur range la quantité saisie dans SON stock
          if (meRef.current && meRef.current.role === 'staff' && p.kind !== 'service' && p.stock != null && row && row.id) {
            await q(sb.rpc('set_stock', { p_product_id: row.id, p_stock: p.stock }));
          }
          return row;
        }),
      // Import d'une liste (Excel / CSV) : nouveaux produits par paquets, puis mises à jour de prix et de stock
      async importProducts(plan, onProgress) {
        const staff = !!(meRef.current && meRef.current.role === 'staff');
        const total = plan.add.length + plan.update.length;
        let done = 0;
        try {
          for (let i = 0; i < plan.add.length; i += 50) {
            const chunk = plan.add.slice(i, i + 50);
            const rows = await q(sb.from('products').insert(chunk.map((p) => (plan.service
              ? { name: p.name, price: p.price || 0, stock: null, kind: 'service', duration_min: p.duration || 60 }
              : { name: p.name, price: p.price || 0, stock: p.stock }))).select('id, name'));
            if (staff && !plan.service) {
              for (const row of rows || []) {
                const p = chunk.find((c) => c.name === row.name);
                if (p && p.stock != null) await q(sb.rpc('set_stock', { p_product_id: row.id, p_stock: p.stock }));
              }
            }
            done += chunk.length;
            if (onProgress) onProgress(done, total);
          }
          for (const u of plan.update) {
            if (u.price != null || u.duration != null) {
              const f = { updated_at: new Date().toISOString() };
              if (u.price != null) f.price = u.price;
              if (u.duration != null) f.duration_min = u.duration;
              await q(sb.from('products').update(f).eq('id', u.id));
            }
            if (u.stock != null) await q(sb.rpc('set_stock', { p_product_id: u.id, p_stock: u.stock }));
            done++;
            if (onProgress) onProgress(done, total);
          }
        } finally {
          await reload();
        }
        return done;
      },
      async setSharedStock(all, ids) {
        const r = await q(sb.rpc('set_shared_stock', { p_all: !!all, p_products: all ? [] : ids }));
        await reload();
        return r;
      },
      myStockShare: () => q(sb.rpc('my_stock_share')),
      async setMyStockShare(v) {
        const r = await q(sb.rpc('set_my_stock_share', { p_all: !!v.all, p_products: v.all ? [] : v.products, p_chef: !!v.chef, p_to: v.to }));
        await reload();
        return r;
      },
      async createStaffAccount(name, phone, password) {
        const r = await q(sb.rpc('create_staff_account', { p_name: name, p_phone: phone, p_password: password }));
        await reload();
        return r;
      },
      claimPayment: async (plan, amount, promo, months) => {
        const m = months || 1;
        try {
          return await q(sb.rpc('claim_payment_months', { p_plan: plan, p_amount: amount, p_promo: promo || '', p_months: m }));
        } catch (x) {
          if (m === 1 && /could not find|claim_payment_months/i.test(String(x && x.message))) return q(sb.rpc('claim_payment', { p_plan: plan, p_amount: amount, p_promo: promo || '' }));
          throw x;
        }
      },
      transferStock: (productId, staffId, qty) =>
        after(() => q(sb.rpc('transfer_stock', { p_product_id: productId, p_staff_id: staffId, p_qty: qty }))),
      async updateProduct(id, p, stockChanged) {
        await q(
          sb
            .from('products')
            .update({ name: p.name, price: p.price, barcode: p.barcode || null, photo: p.photo || null, ...(p.kind === 'service' ? { duration_min: p.duration_min || null } : { category: p.category || null }), updated_at: new Date().toISOString() })
            .eq('id', id),
        );
        if (stockChanged) await q(sb.rpc('set_stock', { p_product_id: id, p_stock: p.stock }));
        reload();
      },
      deleteProduct: (id) => after(() => q(sb.from('products').update({ archived: true }).eq('id', id))),
      restock: (id, qty) => after(() => q(sb.rpc('restock', { p_product_id: id, p_qty: qty }))),
      updateCustomer: (id, f) => {
        const g = { ...f };
        if ('name' in g) g.name = capName(g.name);
        if ('zone' in g) g.zone = capFirst(g.zone);
        if ('address' in g) g.address = capFirst(g.address);
        return after(() => q(sb.from('customers').update(g).eq('id', id)));
      },
      addCustomers: (list) => {
        const have = new Set(stateRef.current.customers.map((c) => c.phone).filter(Boolean));
        const rows = [];
        list.forEach((c) => {
          const phone = normPhone(c.phone);
          if (!c.name || (phone && have.has(phone))) return;
          if (phone) have.add(phone);
          rows.push({ name: capName(c.name).slice(0, 120), phone: phone || null, address: capFirst(c.address).slice(0, 200) });
        });
        if (!rows.length) return Promise.resolve(0);
        return after(() => q(sb.from('customers').insert(rows))).then(() => rows.length);
      },
      addProspect: (p) =>
        after(() =>
          q(
            sb.from('prospects').insert({
              name: capName(p.name),
              phone: normPhone(p.phone) || null,
              interest: p.interest || '',
              zone: capFirst(p.zone),
              notes: p.notes || '',
              follow_up: p.follow_up || null,
            }),
          ),
        ),
      updateProspect: (id, f) =>
        after(() => q(sb.from('prospects').update({ ...f, updated_at: new Date().toISOString() }).eq('id', id))),
      deleteProspect: (id) => after(() => q(sb.from('prospects').delete().eq('id', id))),
      deleteCustomer: (id) => after(() => q(sb.from('customers').delete().eq('id', id))),
      deleteCustomers: (ids, all) => after(() => q(sb.rpc('delete_customers', { p_ids: ids || [], p_all: !!all }))),
      deleteSales: (ids, all) => after(() => q(sb.rpc('delete_sales', { p_ids: ids || [], p_all: !!all }))),
      addStaff: (name, pin) => after(() => q(sb.rpc('add_staff', { p_name: name, p_pin: pin }))),
      async resetStaffPin(id) {
        const pin = String(Math.floor(1000 + Math.random() * 9000));
        await q(sb.rpc('set_staff_pin', { p_staff_id: id, p_pin: pin }));
        reload();
        return pin;
      },
      removeStaff: (id) => after(() => q(sb.rpc('remove_staff', { p_staff_id: id }))),
      approveStaff: (id) => after(() => q(sb.rpc('approve_staff_request', { p_id: id }))),
      rejectStaff: (id) => q(sb.from('staff_requests').delete().eq('id', id)),
      staffRequests: () => q(sb.from('staff_requests').select('id, name, login, created_at').order('created_at')),
      setStaffActive: (id, on) => after(() => q(sb.rpc('set_staff_active', { p_staff_id: id, p_active: on }))),
      setEmployeePassword: (id, pw) => q(sb.rpc('set_employee_password', { p_staff_id: id, p_password: pw })),
      async verifyPin(id, pin) {
        const r = await q(sb.rpc('verify_staff_pin', { p_staff_id: id, p_pin: pin }));
        if (!r.ok) reload();
        return r;
      },
      updateShop: (f) =>
        after(() => q(sb.from('shops').update({ ...f, updated_at: new Date().toISOString() }).eq('user_id', user.id))),
    }),
    [after, reload, flushPending, savePending, user.id],
  );

  const value = useMemo(
    () => ({ ...data, me: data.me || { role: 'owner', shopId: user.id }, user, loaded, sync, pending, actions, isAdmin }),
    [data, user, loaded, sync, pending, actions, isAdmin],
  );
  return <ShopCtx.Provider value={value}>{children}</ShopCtx.Provider>;
}

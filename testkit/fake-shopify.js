'use strict';
/* A stand-in for Shopify for the tests: hands out keys the way the real one does and answers the questions this system asks. Made-up people only. */
const DOMAIN = 'innovationflooring.myshopify.com';
const resp = (status, obj) => ({ok:status >= 200 && status < 300, status:status, json:async () => obj, text:async () => JSON.stringify(obj)});
function make(){
  const state = {tokens:0, calls:[], expireNext:false, down:false, avail:36, drafts:0, docs:{}, orders:0, held:{}};
  /* drafts this system has made, and what shop staff then do with them in Shopify's own admin: make the order, take payment, send the goods */
  const priceOf = id => id === 'gid://shopify/ProductVariant/703' ? 25 : id === 'gid://shopify/ProductVariant/701' ? 20.18 : id === 'gid://shopify/ProductVariant/9101' ? 59.9 : id === 'gid://shopify/ProductVariant/9102' ? 70 : 0;
  function totalOf(input){
    let t = 0;
    (input.lineItems || []).forEach(it => {
      let unit = it.originalUnitPriceWithCurrency ? Number(it.originalUnitPriceWithCurrency.amount) : it.priceOverride ? Number(it.priceOverride.amount) : priceOf(it.variantId);
      if (it.appliedDiscount && it.appliedDiscount.valueType === 'PERCENTAGE') unit = unit * (1 - Number(it.appliedDiscount.value) / 100);
      t += unit * (Number(it.quantity) || 0);
    });
    if (input.appliedDiscount && input.appliedDiscount.valueType === 'FIXED_AMOUNT') t -= Number(input.appliedDiscount.value) || 0;
    return Math.round(t * 100) / 100;
  }
  const money = n => ({shopMoney:{amount:Number(n).toFixed(2)}});
  const seenOrder = o => ({id:o.id, name:o.name, displayFulfillmentStatus:o.fulfilled ? 'FULFILLED' : 'UNFULFILLED', displayFinancialStatus:o.paid ? 'PAID' : 'PENDING', cancelledAt:o.cancelled ? '2026-11-10T10:00:00Z' : null,
    currentTotalPriceSet:money(o.total), totalReceivedSet:money(o.paid ? o.total : 0), totalOutstandingSet:money(o.paid ? 0 : o.total)});
  const docOf = name => Object.values(state.docs).find(d => d.name === name || d.id === name);
  state.staff = {
    addDraft(total){ state.drafts++; const id = 'gid://shopify/DraftOrder/' + (9000 + state.drafts); state.docs[id] = {id:id, name:'#D' + state.drafts, status:'OPEN', total:total, input:null, order:null}; return {id:id, name:'#D' + state.drafts, num:String(9000 + state.drafts)}; },
    makeOrder(name, paid){ const d = docOf(name); state.orders++; d.status = 'COMPLETED'; d.order = {id:'gid://shopify/Order/' + (6000 + state.orders), name:'#' + (3000 + state.orders), total:d.total, paid:!!paid, fulfilled:false, cancelled:false}; return d.order; },
    markPaid(name){ docOf(name).order.paid = true; }, fulfil(name){ docOf(name).order.fulfilled = true; }, setTotal(name, total){ const d = docOf(name); d.total = total; if (d.order) d.order.total = total; }
  };
  const order = {id:'gid://shopify/Order/5001', name:'#2001', createdAt:'2026-11-09T19:53:06Z', displayFinancialStatus:'PAID', displayFulfillmentStatus:'UNFULFILLED', cancelledAt:null, tags:['packs-reserved'], email:'alex@example.com', phone:null,
    totalPriceSet:{shopMoney:{amount:'50.0'}}, totalOutstandingSet:{shopMoney:{amount:'0.0'}}, customer:{id:'gid://shopify/Customer/9', displayName:'Alex Sample'}, shippingAddress:null,
    customAttributes:[{key:'Quote reference', value:'QT-1'}, {key:'Quote estimated total', value:'£282.52'}],
    lineItems:{nodes:[{title:'£50 Order Deposit', variantTitle:'Collection from Clydebank', quantity:1, variant:{id:'gid://shopify/ProductVariant/5', product:{productType:'deposit'}},
      customAttributes:[{key:'Customer name', value:'Alex Sample'}, {key:'Telephone', value:'07700 900123'}, {key:'Postcode', value:'G64 1AA'}, {key:'Flooring product', value:'Royale Oak 12mm Herringbone Laminate'}, {key:'Pack coverage', value:'1.836 m2 per pack'},
        {key:'Room 1 — Living room', value:'5m x 4.6m = 23m2, 2 doorways'}, {key:'_reserve_variant_id', value:'701'}, {key:'_reserve_packs', value:'14'}, {key:'Fitting requested', value:'No — supply only'}, {key:'How you will receive your flooring', value:'Collect from Clydebank'}]}]}};
  const variant = () => ({id:'gid://shopify/ProductVariant/701', title:'Default Title', sku:null, price:'20.18', inventoryQuantity:state.avail, inventoryPolicy:'DENY', rollNumber:null, rollWidth:null, rollLocation:null, rollStatus:null,
    inventoryItem:{id:'gid://shopify/InventoryItem/701', tracked:true, inventoryLevels:{nodes:[{location:{id:'gid://shopify/Location/1', name:'South Elgin Place'}, quantities:[{name:'available', quantity:state.avail}, {name:'on_hand', quantity:state.avail}, {name:'committed', quantity:0}, {name:'reserved', quantity:state.held['gid://shopify/InventoryItem/701'] || 0}]}]}},
    product:{id:'gid://shopify/Product/70', title:'Royale Oak 12mm Herringbone Laminate', productType:'laminate flooring', status:'ACTIVE', coverage:{value:'1.836'}, ppm:null}});
  /* a second, straight-plank laminate, for a customer who changes their mind: state.avail2 is what is free of it */
  state.avail2 = 50;
  const laminate2 = () => ({id:'gid://shopify/ProductVariant/703', title:'Default Title', sku:null, price:'25.00', inventoryQuantity:state.avail2, inventoryPolicy:'DENY', rollNumber:null, rollWidth:null, rollLocation:null, rollStatus:null,
    inventoryItem:{id:'gid://shopify/InventoryItem/703', tracked:true, inventoryLevels:{nodes:[{location:{id:'gid://shopify/Location/1', name:'South Elgin Place'}, quantities:[{name:'available', quantity:state.avail2}, {name:'on_hand', quantity:state.avail2}, {name:'committed', quantity:0}, {name:'reserved', quantity:state.held['gid://shopify/InventoryItem/703'] || 0}]}]}},
    product:{id:'gid://shopify/Product/73', title:'Kensington Oak 8mm Laminate', productType:'laminate flooring', status:'ACTIVE', coverage:{value:'2'}, ppm:null}});
  /* an SPC click vinyl: the underlay is on the back of it */
  const spc = () => ({id:'gid://shopify/ProductVariant/704', title:'Default Title', sku:null, price:'54.83', inventoryQuantity:30, inventoryPolicy:'DENY', rollNumber:null, rollWidth:null, rollLocation:null, rollStatus:null,
    inventoryItem:{id:'gid://shopify/InventoryItem/704', tracked:true, inventoryLevels:{nodes:[{location:{id:'gid://shopify/Location/1', name:'South Elgin Place'}, quantities:[{name:'available', quantity:30}, {name:'on_hand', quantity:30}, {name:'committed', quantity:0}, {name:'reserved', quantity:0}]}]}},
    product:{id:'gid://shopify/Product/74', title:'Hazelnut Oak Click 30 Herringbone Waterproof Vinyl', productType:'Waterproof Click Vinyl', status:'ACTIVE', coverage:{value:'1.905'}, ppm:null}});
  /* an engineered wood floor as the shop's catalogue has them: sold by the pack, with the price per m² alongside */
  const woodQty = () => state.woodAvail == null ? 40 : state.woodAvail;   /* a test can empty the shelf: engineered wood is normally ordered in */
  const wood = () => ({id:'gid://shopify/ProductVariant/702', title:'Default Title', sku:null, price:'82.54', inventoryQuantity:woodQty(), inventoryPolicy:'DENY', rollNumber:null, rollWidth:null, rollLocation:null, rollStatus:null,
    inventoryItem:{id:'gid://shopify/InventoryItem/702', tracked:true, inventoryLevels:{nodes:[{location:{id:'gid://shopify/Location/1', name:'South Elgin Place'}, quantities:[{name:'available', quantity:woodQty()}, {name:'on_hand', quantity:woodQty()}, {name:'committed', quantity:0}, {name:'reserved', quantity:0}]}]}},
    product:{id:'gid://shopify/Product/71', title:'Harbour Engineered Herringbone', productType:'Real Wood Flooring', status:'ACTIVE', coverage:{value:'1.2'}, ppm:{value:JSON.stringify({amount:'68.78', currency_code:'GBP'})}}});
  const roll = (n, w, avail) => ({id:'gid://shopify/ProductVariant/' + n, title:'Roll R-' + n + ' · ' + w + 'm wide', sku:null, price:'0.00', inventoryQuantity:avail, inventoryPolicy:'DENY', rollNumber:{value:'R-' + n}, rollWidth:{value:String(w)}, rollLocation:null, rollStatus:null,
    inventoryItem:{id:'gid://shopify/InventoryItem/' + n, tracked:true, inventoryLevels:{nodes:[{location:{id:'gid://shopify/Location/1', name:'South Elgin Place'}, quantities:[{name:'available', quantity:avail}, {name:'on_hand', quantity:avail}, {name:'committed', quantity:0}, {name:'reserved', quantity:0}]}]}}});
  const carpet = () => ({id:'gid://shopify/Product/80', title:'Silver twist carpet', productType:'Carpet roll', status:'ACTIVE', coverage:null, ppm:{value:JSON.stringify({amount:'10.0', currency_code:'GBP'})}, clearanceRrp:state.carpetRrp ? {value:String(state.carpetRrp)} : null});
  const rolls = () => [roll(801, 4, 300), roll(802, 5, 200)];
  /* a carpet as the website lists it: every colour in every width, one variant each */
  const widthCarpet = () => { const p = {id:'gid://shopify/Product/81', title:'Sirius Deep Frisé Carpet', productType:'Carpet', status:'ACTIVE', coverage:null, ppm:null, clearanceRrp:null, clearanceRef:null, tags:[]}; let n = 810;
    const vs = []; ['Linen', 'Cream', 'Blanched White'].forEach(colour => [3, 4, 5].forEach(w => { n++; vs.push({id:'gid://shopify/ProductVariant/' + n, title:colour + ' / ' + w + 'm', sku:null, price:String(w * 2), compareAtPrice:null, inventoryQuantity:0, inventoryPolicy:'CONTINUE', rollNumber:null, rollWidth:null, rollLocation:null, rollStatus:null,
      inventoryItem:{id:'gid://shopify/InventoryItem/' + n, tracked:false, inventoryLevels:{nodes:[]}}}); }));
    return Object.assign(p, {variants:{nodes:vs}}); };
  /* accessories as the shop's catalogue has them: underlay sold by the roll and made for laminate and wood floors, and beading Shopify is not counting.
     There is no carpet underlay, gripper or door bar product. Stock of the tracked ones goes down when a draft reserves it and back up if that draft is deleted. */
  state.acc = {'gid://shopify/ProductVariant/9101':242, 'gid://shopify/ProductVariant/9102':250, 'gid://shopify/ProductVariant/9104':247};
  const accessory = (n, title, vTitle, price, cov, tracked) => { const id = 'gid://shopify/ProductVariant/' + n, avail = tracked ? state.acc[id] : 0;
    return {id:'gid://shopify/Product/' + n, title:title, productType:'accessories', status:'ACTIVE', coverage:cov ? {value:String(cov)} : null, ppm:null,
      variants:{nodes:[{id:id, title:vTitle, sku:null, price:price, inventoryQuantity:avail, inventoryPolicy:'DENY', rollNumber:null, rollWidth:null, rollLocation:null, rollStatus:null,
        inventoryItem:{id:'gid://shopify/InventoryItem/' + n, tracked:tracked, inventoryLevels:{nodes:tracked ? [{location:{id:'gid://shopify/Location/1', name:'South Elgin Place'}, quantities:[{name:'available', quantity:avail}, {name:'on_hand', quantity:state.acc0[id]}, {name:'committed', quantity:0}, {name:'reserved', quantity:state.acc0[id] - avail}]}] : []}}}]}}; };
  state.acc0 = Object.assign({}, state.acc);
  /* state.gold adds the underlay whose name says 10 m2 while its coverage field says 15, as the live catalogue has it */
  const underlays = () => [accessory(9101, '15 m2 Premium Quality Silver Underlay', '1 Roll', '59.90', 15, true), accessory(9102, '1.8mm Thermo-X UFH Underlay', '1 Roll', '70.00', 10, true)]
    .concat(state.gold ? [accessory(9104, '10 m2 Premium Quality Gold Underlay', '1 Roll', '39.99', 15, true)] : []);
  const beading = () => [accessory(9103, 'White Laminate Beading', 'Default Title', '5.00', 2.4, false)];
  const accVariant = id => { const p = underlays().concat(beading()).find(x => x.variants.nodes[0].id === id); return p ? Object.assign({}, p.variants.nodes[0], {product:Object.assign({}, p, {variants:undefined})}) : null; };
  const reserve = (input, sign) => (input.lineItems || []).forEach(it => { if (it.variantId in state.acc && input.reserveInventoryUntil) state.acc[it.variantId] -= sign * (Number(it.quantity) || 0); });
  function answer(op, vars){
    const base = {shop:{myshopifyDomain:DOMAIN}};
    /* who supplies a product, as the shop's Shopify records it: nobody, unless a check says otherwise in state.suppliers */
    if (op === 'AutoOrderSuppliers') return Object.assign(base, {nodes:(vars.ids || []).map(id => ({id:id, product:{supplier:(state.suppliers || {})[id] ? {value:state.suppliers[id]} : null, actualName:(state.orderNames || {})[id] ? {value:state.orderNames[id]} : null, supplierFloor:null}}))});
    /* the hourly low-stock check: every product with stock, and single variants it has seen before that are no longer listed */
    if (op === 'LowStockScan' || op === 'LowStockVariants'){
      const meta = id => ({tags:[], status:'ACTIVE', clearanceRef:null, supplier:(state.suppliers || {})[id] ? {value:state.suppliers[id]} : null, actualName:(state.orderNames || {})[id] ? {value:state.orderNames[id]} : null});
      const lite = x => ({id:x.id, title:x.title, inventoryQuantity:x.inventoryQuantity, rollWidth:x.rollWidth || null});
      const list = [variant(), laminate2(), wood()].map(x => Object.assign({}, x.product, meta(x.id), {variants:[lite(x)]})).concat([Object.assign({}, carpet(), meta(rolls()[0].id), {variants:rolls().map(lite)})]).concat(underlays().map(u => Object.assign({}, u, meta(u.variants.nodes[0].id), {variants:u.variants.nodes.map(lite)})));
      if (op === 'LowStockScan') return Object.assign(base, {products:{pageInfo:{hasNextPage:false, endCursor:null}, nodes:list.filter(x => x.variants.reduce((t, y) => t + y.inventoryQuantity, 0) > 0).map(x => Object.assign({}, x, {variants:{nodes:x.variants}}))}});
      return Object.assign(base, {nodes:(vars.ids || []).map(id => { const x = list.find(y => y.variants.some(z => z.id === id)); return x ? Object.assign({}, x.variants.find(z => z.id === id), {product:Object.assign({}, x, {variants:undefined})}) : null; })});
    }
    if (op === 'OpsShop') return {shop:{name:'Innovation Flooring Direct', myshopifyDomain:DOMAIN}, locations:{nodes:[{id:'gid://shopify/Location/1', name:'South Elgin Place', isActive:true}]}};
    if (op === 'OpsInbox') return Object.assign(base, {orders:{nodes:[order]}});
    /* the office's stock value reads every stocked variant: the stand-in has none with costs, so the value is the shop's own roll ends */
    if (op === 'GoodsInSearch') return Object.assign(base, {productVariants:{pageInfo:{hasNextPage:false, endCursor:null}, nodes:[]}});
    /* the walk-in floor picker: a few floors of each kind, and the underlays that share their search words */
    if (op === 'OpsCatalogue') return Object.assign(base, {products:{pageInfo:{hasNextPage:false, endCursor:null}, nodes:[Object.assign({tags:[]}, variant().product, {variants:{nodes:[variant()]}}), Object.assign({tags:[]}, laminate2().product, {variants:{nodes:[laminate2()]}}), Object.assign({tags:[]}, wood().product, {variants:{nodes:[wood()]}}), Object.assign({tags:['attached_underlay','flooring_type_spc']}, spc().product, {variants:{nodes:[spc()]}}), Object.assign({tags:[]}, carpet(), {variants:{nodes:rolls()}})].concat(state.widthCarpet ? [widthCarpet()] : []).concat(underlays().map(u => Object.assign({tags:[]}, u)))}});
    if (op === 'OpsSearch' && /accessory_/.test(String(vars.q || ''))){ const q = String(vars.q); state.accSearches = (state.accSearches || []).concat([q]);
      return Object.assign(base, {products:{nodes:/accessory_underlay/.test(q) ? (/NOT tag:for_carpet/.test(q) ? underlays() : []) : /accessory_beading/.test(q) ? beading() : []}}); }
    if (op === 'OpsSearch' && /kensington/i.test(String(vars.q || ''))) return Object.assign(base, {products:{nodes:[Object.assign({}, laminate2().product, {variants:{nodes:[laminate2()]}})]}});
    if (op === 'OpsSearch' && /click 30|hazelnut|\bspc\b/i.test(String(vars.q || ''))) return Object.assign(base, {products:{nodes:[Object.assign({}, spc().product, {variants:{nodes:[spc()]}})]}});
    if (op === 'OpsSearch' && /sirius/i.test(String(vars.q || ''))) return Object.assign(base, {products:{nodes:[widthCarpet()]}});
    if (op === 'OpsSearch' && /harbour/i.test(String(vars.q || ''))) return Object.assign(base, {products:{nodes:[Object.assign({}, wood().product, {variants:{nodes:[wood()]}})]}});
    if (op === 'OpsSearch') return Object.assign(base, {products:{nodes:/royale|oak|laminate/i.test(String(vars.q || '')) ? [Object.assign({}, variant().product, {variants:{nodes:[variant()]}})] : /twist|silver/i.test(String(vars.q || '')) ? [Object.assign(carpet(), {variants:{nodes:rolls()}})] : []}});
    if (op === 'OpsProduct') return Object.assign(base, {product:vars.id === 'gid://shopify/Product/80' ? Object.assign(carpet(), {variants:{nodes:rolls()}}) : null});
    if (op === 'OpsVariants') return Object.assign(base, {nodes:(vars.ids || []).map(id => { const r = rolls().find(x => x.id === id); return id === 'gid://shopify/ProductVariant/701' ? variant() : id === 'gid://shopify/ProductVariant/703' ? laminate2() : id === 'gid://shopify/ProductVariant/704' ? spc() : id === 'gid://shopify/ProductVariant/702' ? wood() : r ? Object.assign(r, {product:carpet()}) : accVariant(id); })});
    /* stock held for a customer's job is a figure of its own in Shopify, kept here per product */
    if (op === 'OpsAdjust' && vars.input.name === 'reserved'){ const c = vars.input.changes[0], cur = state.held[c.inventoryItemId] || 0; if (c.changeFromQuantity !== cur) return {inventoryAdjustQuantities:{inventoryAdjustmentGroup:null, userErrors:[{field:['input'], message:'stale', code:'CHANGE_FROM_QUANTITY_STALE'}]}}; state.held[c.inventoryItemId] = cur + c.delta; return {inventoryAdjustQuantities:{inventoryAdjustmentGroup:{id:'g-held'}, userErrors:[]}}; }
    if (op === 'OpsAdjust'){ const c = vars.input.changes[0]; if (c.changeFromQuantity !== state.avail) return {inventoryAdjustQuantities:{inventoryAdjustmentGroup:null, userErrors:[{field:['input'], message:'stale', code:'CHANGE_FROM_QUANTITY_STALE'}]}}; state.avail += c.delta; return {inventoryAdjustQuantities:{inventoryAdjustmentGroup:{id:'g1'}, userErrors:[]}}; }
    if (op === 'OpsDraftCreate'){
      state.drafts++; state.lastDraft = vars.input; const id = 'gid://shopify/DraftOrder/' + (9000 + state.drafts);
      state.docs[id] = {id:id, name:'#D' + state.drafts, status:'OPEN', total:totalOf(vars.input), input:vars.input, order:null}; reserve(vars.input, 1);
      return {draftOrderCreate:{draftOrder:{id:id, name:'#D' + state.drafts, status:'OPEN'}, userErrors:[]}};
    }
    if (op === 'OpsDraftDelete' && state.failDelete){ state.failDelete = false; return {draftOrderDelete:{deletedId:null, userErrors:[{field:['id'], message:'Draft order could not be deleted'}]}}; }
    if (op === 'OpsDraftDelete'){ const d = state.docs[vars.input.id]; if (d && !d.deleted){ d.deleted = true; d.status = 'DELETED'; if (d.input) reserve(d.input, -1); } state.deletes = (state.deletes || 0) + 1; return {draftOrderDelete:{deletedId:vars.input.id, userErrors:[]}}; }
    if (op === 'OpsDraft'){ if (state.docs[vars.id] && state.docs[vars.id].deleted) return Object.assign(base, {draftOrder:null}); const d = state.docs[vars.id]; return Object.assign(base, {draftOrder:d ? {id:d.id, name:d.name, status:d.status, totalPriceSet:money(d.total), order:d.order ? seenOrder(d.order) : null} : null}); }
    if (op === 'OpsOrder'){ const d = Object.values(state.docs).find(x => x.order && x.order.id === vars.id); return Object.assign(base, {order:d ? seenOrder(d.order) : null}); }
    return base;
  }
  async function fetchImpl(url, init){
    if (state.down) throw new Error('network down');
    if (String(url).endsWith('/admin/oauth/access_token')){
      const b = new URLSearchParams(init.body);
      if (b.get('grant_type') !== 'client_credentials' || b.get('client_id') !== 'test-id' || b.get('client_secret') !== 'test-secret') return resp(401, {error:'invalid_client'});
      state.tokens++; return resp(200, {access_token:'tok' + state.tokens, scope:'read_orders,write_draft_orders,write_inventory', expires_in:86399});
    }
    if (String(url).includes('/graphql.json')){
      if (state.expireNext){ state.expireNext = false; return resp(401, {errors:'[API] Invalid API key or access token'}); }
      if (init.headers['x-shopify-access-token'] !== 'tok' + state.tokens) return resp(401, {errors:'bad token'});
      const body = JSON.parse(init.body), op = (/(?:query|mutation)\s+(\w+)/.exec(body.query) || [])[1]; state.calls.push(op);
      if (op === 'OpsCatalogue' && state.catalogueDelay) await new Promise(r => setTimeout(r, state.catalogueDelay));   /* the whole list takes a while to read on the real store */
      return resp(200, {data:answer(op, body.variables || {})});
    }
    if (String(url).indexOf('https://api.postcodes.io/outcodes/') === 0){
      const c = String(url).split('/').pop(), at = {G81:[55.9, -4.4], G84:[56.014, -4.756], ML5:[55.86, -4.032], G13:[55.893, -4.345], G82:[55.95, -4.57]}[c]; state.geo = (state.geo || 0) + 1;
      return at ? resp(200, {status:200, result:{outcode:c, latitude:at[0], longitude:at[1]}}) : resp(404, {status:404, error:'Outcode not found'});
    }
    throw new Error('the tests do not expect a call to ' + url);
  }
  return {fetchImpl, state, DOMAIN};
}
module.exports = { make };

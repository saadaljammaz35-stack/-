import type { BranchDetailsDto } from '@sumu/contracts';
import { goodOf } from '@sumu/economy';
import { colors, space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { COMPANY_TOUCH, ForecastCard, HeroMoney, PnlCard } from '../../../../features/company.tsx';
import { MoneyField, useAmount } from '../../../../features/MoneyField.tsx';
import { GoodPicture } from '../../../../features/pictures.tsx';
import { ShipmentItem, ShipmentSheet } from '../../../../features/shipments.tsx';
import { ListSheet, Quantity } from '../../../../features/trade.tsx';
import { useAct } from '../../../../features/useAct.ts';
import { api } from '../../../../lib/api.ts';
import { useServerNow } from '../../../../lib/clock.ts';
import { counted, duration, hourOf, money, percent } from '../../../../lib/format.ts';
import { useRead } from '../../../../lib/queries.ts';
import { leftUntil } from '../../../../lib/time-left.ts';
import { t } from '../../../../strings/index.ts';
import { ActionSheet } from '../../../../ui/ActionSheet.tsx';
import { Button } from '../../../../ui/Button.tsx';
import { Hero, HeroText } from '../../../../ui/Hero.tsx';
import { Item } from '../../../../ui/Item.tsx';
import { Load } from '../../../../ui/Load.tsx';
import { Notice } from '../../../../ui/Notice.tsx';
import { Options } from '../../../../ui/Options.tsx';
import { Card, Detail, NavRow, Section, ToggleRow } from '../../../../ui/Rows.tsx';
import { Screen } from '../../../../ui/Screen.tsx';
import { Segments } from '../../../../ui/Segments.tsx';
import { Empty } from '../../../../ui/States.tsx';
import { Stats } from '../../../../ui/Stats.tsx';
import { Stepper } from '../../../../ui/Stepper.tsx';
import { Tag } from '../../../../ui/Tag.tsx';
import { Txt } from '../../../../ui/Txt.tsx';

type Tab = 'sales' | 'stock' | 'make' | 'run' | 'money';
type Product = BranchDetailsDto['products'][number];
type StockRow = BranchDetailsDto['stock'][number];
type Recipe = BranchDetailsDto['recipes'][number];

interface PartProps {
  readonly data: BranchDetailsDto;
}
interface SheetProps extends PartProps {
  readonly onClose: () => void;
}
const canManage = (data: BranchDetailsDto) => data.permissions.includes('manage');

/** فرع واحد من بيعه لمخزونه لإنتاجه لتشغيله لأرقامه، وكل إجراء برقمه قبل التأكيد. */
export default function Branch() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const query = useRead('branch', { params: { id } }, { every: 60_000 });
  const [picked, setPicked] = useState<Tab | null>(null);
  const [ordering, setOrdering] = useState<string | null>(null);
  const data = query.data;
  return (
    <Screen
      testID="branch"
      title={data?.name ?? t.company.branches}
      fallback="/company"
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>
        {(branch) => {
          const makes = branch.model === 'factory' || branch.model === 'farm';
          const tabs: readonly Tab[] = [
            ...(makes ? [] : (['sales'] as const)),
            ...(makes ? (['make'] as const) : []),
            ...(branch.needs.length === 0 && branch.stock.length === 0 ? [] : (['stock'] as const)),
            'run',
            'money',
          ];
          const tab = picked !== null && tabs.includes(picked) ? picked : (tabs[0] ?? 'run');
          return (
            <View style={styles.body}>
              <Head data={branch} />
              <Segments<Tab>
                label={branch.name}
                value={tab}
                onChange={setPicked}
                options={tabs.map((value) => ({ value, label: t.branch.tabs[value] }))}
              />
              {tab === 'sales' ? <Sales data={branch} onOrder={setOrdering} /> : null}
              {tab === 'stock' ? <Stock data={branch} onOrder={setOrdering} /> : null}
              {tab === 'make' ? <Making data={branch} onOrder={setOrdering} /> : null}
              {tab === 'run' ? <Running key={branch.staff} data={branch} /> : null}
              {tab === 'money' ? <Numbers data={branch} /> : null}
              {ordering === null ? null : (
                <OrderSheet data={branch} first={ordering} onClose={() => setOrdering(null)} />
              )}
            </View>
          );
        }}
      </Load>
    </Screen>
  );
}

function Head({ data }: PartProps) {
  const now = useServerNow();
  const { currency } = data.company;
  return (
    <>
      <Hero
        label={t.branch.todayProfit}
        side={<Tag text={t.branch.status[data.status]} tone="dark" />}
      >
        <HeroMoney
          testID="branch-profit"
          minor={data.today.netMinor}
          currency={currency}
          label={t.branch.todayProfit}
        />
        <HeroText>
          {data.status === 'preparing'
            ? t.branch.preparing(leftUntil(data.opensAt, now))
            : `${t.branch.todaySales} ${money(data.today.salesMinor, currency)}`}
        </HeroText>
      </Hero>
      {data.alert === null ? null : (
        <Notice testID="branch-alert" tone="warning" text={data.alert} />
      )}
      <Stats
        columns={3}
        items={[
          { label: t.branch.reputation, value: String(data.reputation) },
          { label: t.branch.quality, value: String(data.quality) },
          { label: t.branch.capacity, value: percent(Math.min(1_000_000, data.capacityPpm)) },
        ]}
      />
    </>
  );
}

/* ---------- البيع ---------- */

function Sales({ data, onOrder }: PartProps & { readonly onOrder: (goodId: string) => void }) {
  const [open, setOpen] = useState<Product | null>(null);
  const { currency } = data.company;
  return (
    <Section title={t.branch.products}>
      <Card>
        {data.products.map((product, index) => {
          const good = product.kind === 'good';
          const empty = good && product.stock === 0;
          return (
            <Item
              key={product.productId}
              testID={`product-${product.productId}`}
              {...(good
                ? {
                    leading: (
                      <GoodPicture
                        id={product.productId}
                        category={goodOf(product.productId)?.category}
                        size={48}
                      />
                    ),
                  }
                : { icon: 'star' as const })}
              title={product.name}
              subtitle={[
                product.soldToday > 0
                  ? t.branch.soldToday(product.soldToday.toLocaleString('en-US'))
                  : null,
                product.stock === null
                  ? null
                  : empty
                    ? t.branch.outOfStock
                    : t.market.left(product.stock.toLocaleString('en-US')),
              ]
                .filter((part) => part !== null)
                .join('، ')}
              minor={product.priceMinor}
              currency={currency}
              {...(product.active
                ? product.missedToday > 0
                  ? {
                      note: t.branch.missed(product.missedToday.toLocaleString('en-US')),
                    }
                  : {}
                : { trailing: <Tag text={t.market.listingStatus.cancelled} tone="gray" /> })}
              {...(canManage(data) ? { onPress: () => setOpen(product) } : {})}
              last={index === data.products.length - 1}
            />
          );
        })}
      </Card>
      {canManage(data) && data.model === 'store' ? (
        <Button
          testID="order-stock"
          label={t.branch.order}
          onPress={() => onOrder(data.needs[0]?.goodId ?? '')}
        />
      ) : null}
      {open === null ? null : (
        <PriceSheet
          key={open.productId}
          data={data}
          product={open}
          onClose={() => setOpen(null)}
          onOrder={() => {
            setOpen(null);
            onOrder(open.productId);
          }}
        />
      )}
    </Section>
  );
}

function PriceSheet({
  data,
  product,
  onClose,
  onOrder,
}: SheetProps & { readonly product: Product; readonly onOrder: () => void }) {
  const act = useAct();
  const { currency } = data.company;
  const price = useAmount(currency, BigInt(product.priceMinor));
  const [active, setActive] = useState(product.active);
  const show = (minor: string) => money(minor, currency);
  const ratio = price.minor === null ? 1 : Number(price.minor) / Number(product.referenceMinor);
  const save = async () => {
    if (price.minor === null) return;
    const body = { productId: product.productId, priceMinor: price.minor.toString(), active };
    const done = await act.run(
      `price:${data.id}:${JSON.stringify(body)}`,
      () => api('setProduct', { params: { id: data.id }, body }),
      { touch: COMPANY_TOUCH, done: t.branch.priceSaved, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="price-sheet"
      title={product.name}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: t.branch.setPrice,
        disabled: price.minor === null,
        onPress: () => void save(),
      }}
      {...(product.kind === 'good'
        ? { secondary: { label: t.branch.order, onPress: onOrder } }
        : {})}
    >
      <MoneyField
        testID="product-price"
        label={t.branch.productPrice}
        input={price}
        hint={t.branch.expects(show(product.referenceMinor))}
        presets={[90n, 100n, 110n].map((part) => ({
          minor: (BigInt(product.referenceMinor) * part) / 100n,
        }))}
      />
      <Card tone="mint">
        <Detail label={t.market.priceToday} value={show(product.referenceMinor)} />
        <Detail label={t.branch.unitCostLabel} value={show(product.unitCostMinor)} />
        <Detail
          label={t.branch.margin}
          value={
            price.minor === null
              ? ''
              : show((price.minor - BigInt(product.unitCostMinor)).toString())
          }
          strong
          last
        />
      </Card>
      {ratio > 1.03 ? (
        <Txt v="label" style={{ color: colors.warning }}>
          {t.branch.priceHigh}
        </Txt>
      ) : ratio < 0.97 ? (
        <Txt v="label" c="positive">
          {t.branch.priceLow}
        </Txt>
      ) : null}
      <ToggleRow title={t.branch.selling} value={active} onChange={setActive} last />
    </ActionSheet>
  );
}

/* ---------- المخزون ---------- */

function Stock({ data, onOrder }: PartProps & { readonly onOrder: (goodId: string) => void }) {
  const now = useServerNow();
  const [open, setOpen] = useState<StockRow | null>(null);
  const [parcel, setParcel] = useState<string | null>(null);
  const { currency } = data.company;
  const total = data.stock.reduce((sum, row) => sum + BigInt(row.valueMinor), 0n);
  const shipment = data.shipments.find(({ id }) => id === parcel);
  return (
    <>
      {data.shipments.length === 0 ? null : (
        <Section title={t.branch.onTheWay}>
          <Card>
            {data.shipments.map((item, index) => (
              <ShipmentItem
                key={item.id}
                shipment={item}
                now={now}
                onPress={() => setParcel(item.id)}
                last={index === data.shipments.length - 1}
              />
            ))}
          </Card>
        </Section>
      )}
      <Section title={t.branch.tabs.stock}>
        {data.stock.length === 0 ? (
          <Empty icon="box" title={t.branch.stockEmpty} body={t.branch.stockEmptyBody} />
        ) : (
          <Card>
            {data.stock.map((row) => (
              <Item
                key={row.id}
                testID={`stock-${row.goodId}`}
                leading={
                  <GoodPicture id={row.goodId} category={goodOf(row.goodId)?.category} size={48} />
                }
                title={row.name}
                subtitle={t.branch.average(money(row.unitCostMinor, currency))}
                value={`${row.quantity.toLocaleString('en-US')} ${row.unit}`}
                note={
                  row.reserved > 0
                    ? t.market.held(row.reserved.toLocaleString('en-US'))
                    : money(row.valueMinor, currency)
                }
                {...(canManage(data) ? { onPress: () => setOpen(row) } : {})}
              />
            ))}
            <Detail
              label={t.branch.stockValue}
              value={money(total.toString(), currency)}
              strong
              last
            />
          </Card>
        )}
      </Section>
      {canManage(data) && data.needs.length > 0 ? (
        <Button
          testID="order-stock"
          label={t.branch.order}
          onPress={() => onOrder(data.needs[0]?.goodId ?? '')}
        />
      ) : null}
      {open === null ? null : (
        <StockSheet key={open.id} data={data} row={open} onClose={() => setOpen(null)} />
      )}
      {shipment === undefined ? null : (
        <ShipmentSheet key={shipment.id} shipment={shipment} onClose={() => setParcel(null)} />
      )}
    </>
  );
}

function StockSheet({ data, row, onClose }: SheetProps & { readonly row: StockRow }) {
  const act = useAct();
  const { currency } = data.company;
  const [step, setStep] = useState<'menu' | 'wholesale' | 'move' | 'list'>('menu');
  const free = Math.max(1, row.quantity - row.reserved);
  const [quantity, setQuantity] = useState(free);
  const [target, setTarget] = useState(data.siblings[0]?.id ?? '');
  if (step === 'list') {
    return (
      <ListSheet
        asset={{
          kind: 'stock',
          assetId: row.id,
          title: row.name,
          currency,
          max: free,
          suggestedMinor: row.wholesaleMinor,
          companyId: data.company.id,
        }}
        onClose={onClose}
      />
    );
  }
  const total = BigInt(row.wholesaleMinor) * BigInt(quantity);
  const go = async () => {
    const done =
      step === 'wholesale'
        ? await act.run(
            `wholesale:${row.id}:${quantity}:${row.wholesaleMinor}`,
            (options) =>
              api(
                'sellWholesale',
                {
                  params: { id: data.id },
                  body: { goodId: row.goodId, quantity, unitMinor: row.wholesaleMinor },
                },
                options,
              ),
            {
              touch: COMPANY_TOUCH,
              done: ({ totalMinor }) => t.branch.wholesaled(money(totalMinor, currency)),
              inline: true,
            },
          )
        : await act.run(
            `move:${row.id}:${quantity}:${target}`,
            (options) =>
              api(
                'moveStock',
                {
                  params: { id: data.id },
                  body: { toBranchId: target, goodId: row.goodId, quantity },
                },
                options,
              ),
            { touch: COMPANY_TOUCH, done: t.branch.moved, inline: true },
          );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="stock-sheet"
      title={row.name}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      {...(step === 'menu'
        ? {}
        : {
            action: {
              label:
                step === 'wholesale'
                  ? t.market.sellNowAction(money(total.toString(), currency))
                  : t.branch.item.move,
              onPress: () => void go(),
            },
            secondary: { label: t.common.back, onPress: () => setStep('menu') },
          })}
    >
      {step === 'menu' ? (
        <Card>
          <NavRow
            testID="wholesale"
            icon="coins"
            title={t.branch.item.wholesale}
            subtitle={t.branch.item.wholesaleHint(money(row.wholesaleMinor, currency))}
            onPress={() => setStep('wholesale')}
          />
          <NavRow
            testID="list-stock"
            icon="tag"
            title={t.branch.item.list}
            subtitle={t.market.listHint}
            onPress={() => setStep('list')}
            last={data.siblings.length === 0}
          />
          {data.siblings.length === 0 ? null : (
            <NavRow
              testID="move-stock"
              icon="truck"
              title={t.branch.item.move}
              onPress={() => setStep('move')}
              last
            />
          )}
        </Card>
      ) : (
        <>
          <Quantity value={quantity} max={free} onChange={setQuantity} />
          {step === 'move' ? (
            <Segments
              label={t.branch.toBranch}
              value={target}
              onChange={setTarget}
              options={data.siblings.map(({ id, name }) => ({ value: id, label: name }))}
            />
          ) : null}
        </>
      )}
    </ActionSheet>
  );
}

function OrderSheet({ data, first, onClose }: SheetProps & { readonly first: string }) {
  const act = useAct();
  const { currency } = data.company;
  const [goodId, setGoodId] = useState(first);
  const [quantity, setQuantity] = useState(100);
  const [source, setSource] = useState<'local' | 'international'>('local');
  const [insured, setInsured] = useState(false);
  const quotes = useRead(
    'supplyQuotes',
    {
      params: { id: data.id },
      query: { goodId, quantity, insured: insured ? 'true' : 'false' },
    },
    { enabled: goodId !== '' },
  );
  const quote = quotes.data?.quotes.find((item) => item.source === source);
  const show = (minor: string) => money(minor, currency);
  const order = async () => {
    if (quote === undefined) return;
    const body = { goodId, quantity, source, insured, totalMinor: quote.totalMinor };
    const done = await act.run(
      `order:${data.id}:${JSON.stringify(body)}`,
      (options) => api('orderSupply', { params: { id: data.id }, body }, options),
      { touch: COMPANY_TOUCH, done: t.branch.ordered, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="order-sheet"
      title={t.branch.order}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: quote === undefined ? t.branch.order : t.branch.orderAction(show(quote.totalMinor)),
        disabled: quote === undefined,
        onPress: () => void order(),
      }}
    >
      <Segments
        label={t.branch.orderWhat}
        value={goodId}
        onChange={setGoodId}
        options={data.needs.map((need) => ({ value: need.goodId, label: need.name }))}
      />
      <Quantity
        key={goodId}
        testID="order-quantity"
        label={`${t.branch.orderQuantity} (${data.needs.find((need) => need.goodId === goodId)?.unit ?? ''})`}
        value={quantity}
        max={100_000}
        onChange={setQuantity}
      />
      <Load query={quotes}>
        {({ quotes: options }) => (
          <Options
            label={t.branch.sources.local}
            testID="source"
            value={source}
            onChange={setSource}
            options={options.map((item) => ({
              value: item.source,
              label: t.branch.sources[item.source],
              hint: t.branch.sourceHint(duration(item.minutes * 60), show(item.landedMinor)),
              side: show(item.totalMinor),
              icon: item.source === 'local' ? 'truck' : 'globe',
            }))}
          />
        )}
      </Load>
      <ToggleRow
        title={t.branch.insure}
        subtitle={t.branch.insureHint}
        value={insured}
        onChange={setInsured}
        last
      />
      {quote === undefined ? null : (
        <Card tone="mint">
          <Detail label={t.shipments.goods} value={show(quote.goodsMinor)} />
          <Detail label={t.shipments.shipping} value={show(quote.shippingMinor)} />
          {quote.dutiesMinor === '0' ? null : (
            <Detail label={t.shipments.duties} value={show(quote.dutiesMinor)} />
          )}
          {quote.insuranceMinor === '0' ? null : (
            <Detail label={t.shipments.insurance} value={show(quote.insuranceMinor)} />
          )}
          <Detail label={t.shipments.total} value={show(quote.totalMinor)} strong last />
        </Card>
      )}
    </ActionSheet>
  );
}

/* ---------- الإنتاج ---------- */

function Making({ data, onOrder }: PartProps & { readonly onOrder: (goodId: string) => void }) {
  const now = useServerNow(10_000);
  const [open, setOpen] = useState<Recipe | null>(null);
  const running = data.runs.filter(({ status }) => status === 'running');
  const done = data.runs.filter(({ status }) => status === 'done');
  return (
    <>
      <Txt v="label" c="inkSoft">
        {t.branch.lines(running.length, data.lines)}
      </Txt>
      {running.length === 0 ? null : (
        <Section title={t.branch.running}>
          <Card>
            {running.map((run, index) => (
              <Item
                key={run.id}
                testID="run"
                icon="factory"
                title={`${run.name} ×${run.batches}`}
                subtitle={t.branch.ready(leftUntil(run.endsAt, now))}
                last={index === running.length - 1}
              />
            ))}
          </Card>
        </Section>
      )}
      <Section title={t.branch.recipes}>
        <Card>
          {data.recipes.map((recipe, index) => (
            <Item
              key={recipe.id}
              testID={`recipe-${recipe.id}`}
              leading={
                <GoodPicture id={recipe.id} category={goodOf(recipe.id)?.category} size={48} />
              }
              title={recipe.name}
              subtitle={`${t.branch.makes(recipe.units.toLocaleString('en-US'), duration(recipe.minutes * 60))}، ${t.branch.needs} ${recipe.inputs
                .map((input) => `${input.need.toLocaleString('en-US')} ${input.name}`)
                .join('، ')}`}
              {...(canManage(data) ? { onPress: () => setOpen(recipe) } : {})}
              last={index === data.recipes.length - 1}
            />
          ))}
        </Card>
      </Section>
      {canManage(data) && data.needs.length > 0 ? (
        <Button
          testID="order-stock"
          label={t.branch.order}
          onPress={() => onOrder(data.needs[0]?.goodId ?? '')}
        />
      ) : null}
      {done.length === 0 ? null : (
        <Section title={t.branch.finished}>
          <Card>
            {done.map((run, index) => (
              <Item
                key={run.id}
                icon="check"
                title={`${run.name} ×${run.batches}`}
                subtitle={t.branch.made(
                  (run.goodUnits ?? 0).toLocaleString('en-US'),
                  (run.wasteUnits ?? 0).toLocaleString('en-US'),
                )}
                last={index === done.length - 1}
              />
            ))}
          </Card>
        </Section>
      )}
      {open === null ? null : (
        <RunSheet
          key={open.id}
          data={data}
          recipe={open}
          onClose={() => setOpen(null)}
          onOrder={(goodId) => {
            setOpen(null);
            onOrder(goodId);
          }}
        />
      )}
    </>
  );
}

function RunSheet({
  data,
  recipe,
  onClose,
  onOrder,
}: SheetProps & { readonly recipe: Recipe; readonly onOrder: (goodId: string) => void }) {
  const act = useAct();
  const { currency } = data.company;
  const [batches, setBatches] = useState(1);
  const missing = recipe.inputs.find((input) => input.need * batches > input.stock);
  const start = async () => {
    const body = { recipe: recipe.id, batches };
    const done = await act.run(
      `run:${data.id}:${JSON.stringify(body)}`,
      (options) => api('startRun', { params: { id: data.id }, body }, options),
      { touch: COMPANY_TOUCH, done: t.branch.runStarted, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="run-sheet"
      title={recipe.name}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: t.branch.makeAction,
        disabled: missing !== undefined,
        onPress: () => void start(),
      }}
      {...(missing === undefined
        ? {}
        : {
            secondary: {
              label: `${t.branch.order}: ${missing.name}`,
              onPress: () => onOrder(missing.goodId),
            },
          })}
    >
      <Stepper
        testID="batches"
        label={t.branch.batches}
        value={batches}
        max={48}
        onChange={setBatches}
      />
      <Card tone="mint">
        <Detail
          label={t.branch.stockLeft}
          value={(recipe.units * batches).toLocaleString('en-US')}
          strong
        />
        <Detail
          label={t.branch.runCost}
          value={money((BigInt(recipe.runningMinor) * BigInt(batches)).toString(), currency)}
        />
        <Detail
          label={t.property.developTime}
          value={duration(recipe.minutes * batches * 60)}
          last
        />
      </Card>
      <Card>
        {recipe.inputs.map((input, index) => (
          <Detail
            key={input.goodId}
            label={`${(input.need * batches).toLocaleString('en-US')} ${input.unit} ${input.name}`}
            value={t.branch.stockHas(input.stock.toLocaleString('en-US'))}
            last={index === recipe.inputs.length - 1}
          />
        ))}
      </Card>
    </ActionSheet>
  );
}

/* ---------- التشغيل ---------- */

type Change = Partial<{
  staff: number;
  hours: [number, number];
  hasManager: boolean;
  paused: boolean;
  autoWholesale: boolean;
  autoRestock: boolean;
}>;

function Running({ data }: PartProps) {
  const router = useRouter();
  const act = useAct();
  const { currency } = data.company;
  const show = (minor: string) => money(minor, currency);
  const [staff, setStaff] = useState(data.staff);
  const [hours, setHours] = useState<[number, number]>([data.hours[0], data.hours[1]]);
  const [sheet, setSheet] = useState<'upgrade' | 'close' | 'sell' | null>(null);
  const makes = data.model === 'factory' || data.model === 'farm';
  const dirty = staff !== data.staff || hours[0] !== data.hours[0] || hours[1] !== data.hours[1];
  const change = (body: Change) =>
    act.run(
      `branch:${data.id}:${JSON.stringify(body)}`,
      () => api('updateBranch', { params: { id: data.id }, body }),
      { touch: COMPANY_TOUCH, done: t.branch.saved },
    );
  const close = async () => {
    const done = await act.run(
      `close:${data.id}`,
      (options) => api('closeBranch', { params: { id: data.id } }, options),
      { touch: COMPANY_TOUCH, done: t.branch.closed, inline: true },
    );
    if (done !== undefined) {
      setSheet(null);
      router.replace({ pathname: '/company/[id]', params: { id: data.company.id } });
    }
  };
  const upgrade = async () => {
    if (data.upgrade === null) return;
    const body = { priceMinor: data.upgrade.priceMinor };
    const done = await act.run(
      `upgrade:${data.id}:${data.level}`,
      (options) => api('upgradeBranch', { params: { id: data.id }, body }, options),
      { touch: COMPANY_TOUCH, done: t.branch.upgraded, inline: true },
    );
    if (done !== undefined) setSheet(null);
  };
  const premises = (
    <Section title={t.branch.premises}>
      <Card>
        <Detail
          label={t.branch.premisesKinds[data.premises.kind]}
          value={`${data.districtName}، ${data.cityName}`}
        />
        <Detail
          label={t.branch.rent}
          value={t.branch.rentPerDay(show(data.premises.rentMinor))}
          last
        />
      </Card>
    </Section>
  );
  if (!canManage(data)) return premises;
  return (
    <>
      <Section title={t.branch.crew}>
        <Card>
          <View style={styles.crew}>
            <Stepper
              testID="staff"
              label={t.branch.staff}
              value={staff}
              min={0}
              max={data.staffMax}
              onChange={setStaff}
            />
            <Txt v="label" c="inkSoft">
              {`${t.branch.crewHint(String(data.staffNeeded), String(data.staffMax))}. ${t.branch.crewWage(show(data.staffWageMinor))}`}
            </Txt>
          </View>
          <ToggleRow
            testID="manager"
            title={t.branch.manager}
            subtitle={t.branch.managerHint(show(data.managerWageMinor))}
            value={data.hasManager}
            onChange={(hasManager) => void change({ hasManager })}
          />
          <ToggleRow
            testID="auto-restock"
            title={t.branch.autoRestock}
            subtitle={data.hasManager ? t.branch.autoRestockHint : t.branch.needsManager}
            value={data.autoRestock}
            onChange={(autoRestock) => void change({ autoRestock })}
            last={!makes}
          />
          {makes ? (
            <ToggleRow
              testID="auto-wholesale"
              title={t.branch.autoWholesale}
              subtitle={t.branch.autoWholesaleHint}
              value={data.autoWholesale}
              onChange={(autoWholesale) => void change({ autoWholesale })}
              last
            />
          ) : null}
        </Card>
      </Section>
      {makes ? null : (
        <Section title={t.branch.hours}>
          <Card>
            <View style={styles.crew}>
              <Stepper
                label={t.branch.opens}
                value={hours[0]}
                min={0}
                max={hours[1] - 4}
                format={hourOf}
                onChange={(from) => setHours([from, hours[1]])}
              />
              <Stepper
                label={t.branch.closes}
                value={hours[1]}
                min={hours[0] + 4}
                max={24}
                format={hourOf}
                onChange={(to) => setHours([hours[0], to])}
              />
            </View>
          </Card>
        </Section>
      )}
      {dirty ? (
        <Button
          testID="save-branch"
          label={t.branch.save}
          busy={act.busy !== null}
          onPress={() => void change({ staff, hours })}
        />
      ) : null}
      {premises}
      <Card>
        {data.upgrade === null ? null : (
          <NavRow
            testID="upgrade"
            icon="up"
            title={t.branch.upgrade}
            subtitle={`${t.branch.level(data.level + 1)}، ${show(data.upgrade.priceMinor)}`}
            onPress={() => setSheet('upgrade')}
          />
        )}
        <ToggleRow
          testID="pause"
          title={t.branch.pause}
          subtitle={t.branch.pauseHint}
          value={data.status === 'paused'}
          onChange={(paused) => void change({ paused })}
        />
        <NavRow
          testID="sell-branch"
          icon="tag"
          title={t.branch.sell}
          subtitle={t.branch.sellHint}
          onPress={() => setSheet('sell')}
        />
        <NavRow
          testID="close-branch"
          icon="trash"
          danger
          title={t.branch.close}
          onPress={() => setSheet('close')}
          last
        />
      </Card>
      {sheet === 'upgrade' && data.upgrade !== null ? (
        <ActionSheet
          open
          testID="upgrade-sheet"
          title={t.branch.upgrade}
          onClose={() => setSheet(null)}
          busy={act.busy !== null}
          error={act.error}
          action={{
            label: t.branch.upgradeAction(show(data.upgrade.priceMinor)),
            onPress: () => void upgrade(),
          }}
        >
          <Txt c="inkSoft">{t.branch.upgradeBody}</Txt>
          <Card>
            <Detail
              label={`${t.branch.before}: ${t.branch.profit}`}
              value={show(data.upgrade.now.profitMinor)}
              last
            />
          </Card>
          <Txt w="bold">{t.branch.after}</Txt>
          <ForecastCard forecast={data.upgrade.next} currency={currency} />
        </ActionSheet>
      ) : null}
      {sheet === 'close' ? (
        <ActionSheet
          open
          title={t.branch.close}
          onClose={() => setSheet(null)}
          busy={act.busy !== null}
          error={act.error}
          action={{ label: t.branch.close, danger: true, onPress: () => void close() }}
        >
          <Txt>{t.branch.closeBody(show(data.closeValueMinor))}</Txt>
        </ActionSheet>
      ) : null}
      {sheet === 'sell' ? (
        <ListSheet
          asset={{
            kind: 'branch',
            assetId: data.id,
            title: data.name,
            currency,
            max: 1,
            suggestedMinor: data.closeValueMinor,
            companyId: data.company.id,
          }}
          onClose={() => setSheet(null)}
        />
      ) : null}
    </>
  );
}

function Numbers({ data }: PartProps) {
  const [period, setPeriod] = useState<'today' | 'week'>('today');
  return (
    <>
      <Segments
        label={t.company.period}
        value={period}
        onChange={setPeriod}
        options={[
          { value: 'today', label: t.company.todayTab },
          { value: 'week', label: t.company.weekTab },
        ]}
      />
      <PnlCard pnl={data[period]} currency={data.company.currency} />
      <Txt v="label" c="inkSoft">
        {`${t.branch.level(data.level)}، ${counted(data.staff, {
          one: 'موظف واحد',
          two: 'موظفين',
          few: 'موظفين',
          many: 'موظف',
        })}`}
      </Txt>
    </>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  crew: { paddingVertical: 10, gap: 8 },
});

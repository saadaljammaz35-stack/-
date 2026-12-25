import type { StockDetailsDto, StockOrderDto } from '@sumu/contracts';
import { CURRENCIES } from '@sumu/economy';
import { colors, space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { PriceLine } from '../../../features/charts.tsx';
import { MoneyField, useAmount } from '../../../features/MoneyField.tsx';
import { Change } from '../../../features/pictures.tsx';
import { count, NewsItem, OrderItem, signedMoney, STOCK_TOUCH } from '../../../features/stocks.tsx';
import { wholeNumber } from '../../../features/trade.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api, messageOf } from '../../../lib/api.ts';
import { useServerNow } from '../../../lib/clock.ts';
import { bps, dateOnly, money, percent, when } from '../../../lib/format.ts';
import { usePreview, useRead } from '../../../lib/queries.ts';
import { leftUntil } from '../../../lib/time-left.ts';
import { t } from '../../../strings/index.ts';
import { ActionSheet } from '../../../ui/ActionSheet.tsx';
import { Button } from '../../../ui/Button.tsx';
import { ConfirmSheet } from '../../../ui/ConfirmSheet.tsx';
import { Field } from '../../../ui/Field.tsx';
import { IconButton } from '../../../ui/IconButton.tsx';
import { useLayout } from '../../../ui/layout.ts';
import { Load } from '../../../ui/Load.tsx';
import { Money } from '../../../ui/Money.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Card, Detail, NavRow, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Segments } from '../../../ui/Segments.tsx';
import { Stats } from '../../../ui/Stats.tsx';
import { Tag, Tags } from '../../../ui/Tag.tsx';
import { Txt } from '../../../ui/Txt.tsx';

type Side = 'buy' | 'sell';
type Range = 'day' | 'week' | 'month' | 'year';

/** صفحة السهم: السعر ورسمه من الصفقات، والعمق، وملكيتك، وكل ما أفصحت عنه الشركة. */
export default function StockScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const query = useRead('stock', { params: { id } }, { every: 30_000 });
  const [order, setOrder] = useState<Side | null>(null);
  const act = useAct();
  const data = query.data;
  const watched = data?.stock.watched ?? false;
  const listed = data?.stock.status === 'listed';
  return (
    <Screen
      testID="stock"
      title={data?.stock.name ?? t.stocks.title}
      fallback="/stocks"
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
      action={
        data === undefined ? undefined : (
          <IconButton
            testID="watch-stock"
            icon={watched ? 'heartFull' : 'heart'}
            label={watched ? t.stocks.unfavourite : t.stocks.favourite}
            onPress={() =>
              void act.run(
                `watch:${id}:${watched}`,
                () => api('watch', { body: { kind: 'stock', ref: id, on: !watched } }),
                { touch: ['stocks'] },
              )
            }
          />
        )
      }
      footer={
        data === undefined || !listed ? null : (
          <View style={styles.pair}>
            <View style={styles.grow}>
              <Button testID="buy-stock" label={t.stocks.buy} onPress={() => setOrder('buy')} />
            </View>
            <View style={styles.grow}>
              <Button
                testID="sell-stock"
                kind="secondary"
                label={t.stocks.sell}
                disabled={data.position === null || data.position.shares === '0'}
                onPress={() => setOrder('sell')}
              />
            </View>
          </View>
        )
      }
    >
      <Load query={query}>
        {(details) => (
          <>
            <Page data={details} />
            {order === null ? null : (
              <OrderSheet data={details} side={order} onClose={() => setOrder(null)} />
            )}
          </>
        )}
      </Load>
    </Screen>
  );
}

function Page({ data }: { readonly data: StockDetailsDto }) {
  const router = useRouter();
  const now = useServerNow();
  const [alerting, setAlerting] = useState(false);
  const [cancelling, setCancelling] = useState<StockOrderDto | null>(null);
  const act = useAct();
  const { stock, session, day, position } = data;
  const show = (minor: string) => money(minor, stock.currency);
  const companyId = data.companyId;
  // المساهم يفتح لوحة شركته، وغيره يشوف صفحتها العامة.
  const inside = (useRead('companies', {}).data?.companies ?? []).some(
    ({ id }) => id === companyId,
  );
  return (
    <View style={styles.body}>
      <View style={styles.head}>
        <Txt v="label" c="inkSoft">
          {`${stock.code}، ${stock.sector}`}
        </Txt>
        <View style={styles.price}>
          <Money
            testID="stock-price"
            minor={stock.lastMinor}
            currency={stock.currency}
            size={34}
            currencySize={17}
            spokenLabel={t.stocks.price}
          />
          {stock.traded ? <Change bps={stock.changeBps} /> : null}
        </View>
        <Tags>
          <Tag
            text={
              stock.status !== 'listed'
                ? t.stocks.status[stock.status]
                : session.open
                  ? t.stocks.closesIn(leftUntil(session.closesAt, now))
                  : t.stocks.opensIn(leftUntil(session.opensAt, now))
            }
            tone={stock.status !== 'listed' ? 'red' : session.open ? 'mint' : 'gray'}
            icon="clock"
          />
          <Tag
            text={`${t.stocks.liquidity} ${t.stocks.liquidityNames[stock.liquidity]}`}
            tone={stock.liquidity === 'high' ? 'mint' : 'gray'}
          />
          {stock.playerOwned ? <Tag text={t.stocks.playerOwned} tone="gold" /> : null}
        </Tags>
      </View>
      {data.haltReason === null ? null : <Notice tone="warning" text={data.haltReason} />}
      <Chart id={stock.id} name={stock.name} />
      {position === null ? null : (
        <Section title={t.stocks.position}>
          <Stats
            items={[
              {
                testID: 'my-shares',
                label: t.stocks.owned,
                value: count(position.shares),
                hint: `${t.stocks.ownership} ${percent(position.ownershipPpm, 2)}`,
              },
              { label: t.stocks.worth, minor: position.valueMinor, currency: stock.currency },
              {
                label: t.stocks.unrealised,
                value: signedMoney(position.unrealisedMinor, stock.currency),
              },
              { label: t.stocks.average, value: show(position.averageMinor) },
              {
                label: t.stocks.realised,
                value: signedMoney(position.realisedMinor, stock.currency),
              },
              { label: t.stocks.dividends, value: show(position.dividendsMinor) },
            ]}
          />
          {position.reserved === '0' ? null : (
            <Txt v="label" c="inkSoft">
              {`${t.stocks.reserved}: ${count(position.reserved)}`}
            </Txt>
          )}
        </Section>
      )}
      {data.orders.length === 0 ? null : (
        <Section title={t.stocks.orders}>
          <Card>
            {data.orders.map((order, index) => (
              <OrderItem
                key={order.id}
                order={order}
                onPress={order.status === 'open' ? () => setCancelling(order) : undefined}
                last={index === data.orders.length - 1}
              />
            ))}
          </Card>
        </Section>
      )}
      <Book data={data} />
      <Card>
        {day.openMinor === null ? null : (
          <Detail label={t.stocks.opened} value={show(day.openMinor)} />
        )}
        {day.highMinor === null ? null : (
          <Detail label={t.stocks.high} value={show(day.highMinor)} />
        )}
        {day.lowMinor === null ? null : <Detail label={t.stocks.low} value={show(day.lowMinor)} />}
        <Detail label={t.stocks.previous} value={show(day.previousMinor)} />
        <Detail
          label={t.stocks.limits}
          value={`${show(data.band.lowMinor)} - ${show(data.band.highMinor)}`}
        />
        <Detail label={t.stocks.volume} value={t.stocks.shares(count(stock.volume))} />
        <Detail label={t.stocks.players} value={count(day.playerVolume)} />
        <Detail label={t.stocks.system} value={count(day.systemVolume)} />
        <Detail label={t.stocks.cap} value={show(data.capMinor)} />
        <Detail label={t.stocks.total} value={count(data.totalShares)} last />
      </Card>
      <Card>
        <NavRow
          testID="stock-alert"
          icon="bell"
          title={t.stocks.alert}
          subtitle={
            data.alerts.length === 0
              ? undefined
              : data.alerts
                  .map((alert) =>
                    t.stocks.alertLine(t.stocks[alert.direction], show(alert.priceMinor)),
                  )
                  .join('، ')
          }
          onPress={() => setAlerting(true)}
          last={companyId === null}
        />
        {companyId === null ? null : (
          <>
            <NavRow
              testID="open-stock-company"
              icon="briefcase"
              title={t.stocks.openCompany}
              onPress={() =>
                router.push({
                  pathname: inside ? '/company/[id]' : '/community/company/[id]',
                  params: { id: companyId },
                })
              }
            />
            <NavRow
              testID="report-stock-company"
              icon="flag"
              title={t.courts.report}
              onPress={() =>
                router.push({
                  pathname: '/courts/report',
                  params: { companyId, name: stock.name },
                })
              }
              last
            />
          </>
        )}
      </Card>
      {data.bio === '' ? null : (
        <Section title={t.stocks.about}>
          <Txt c="inkSoft">{data.bio}</Txt>
        </Section>
      )}
      {data.owners.length === 0 ? null : (
        <Section title={t.stocks.owners}>
          <Card>
            {data.owners.map((owner, index) => (
              <Detail
                key={owner.name}
                label={owner.name}
                value={percent(owner.ppm, 2)}
                last={index === data.owners.length - 1}
              />
            ))}
          </Card>
        </Section>
      )}
      <Reports data={data} />
      {data.trades.length === 0 ? null : (
        <Section title={t.stocks.trades}>
          <Card>
            {data.trades.slice(0, 8).map((trade, index, all) => (
              <Detail
                key={trade.id}
                label={`${t.stocks.shares(count(trade.shares))}، ${t.stocks.source[trade.source]}، ${when(trade.at, now)}`}
                value={show(trade.priceMinor)}
                last={index === all.length - 1}
              />
            ))}
          </Card>
        </Section>
      )}
      {data.news.length === 0 ? null : (
        <Section title={t.stocks.tabs.news}>
          <Card>
            {data.news.map((item, index) => (
              <NewsItem key={item.id} item={item} last={index === data.news.length - 1} />
            ))}
          </Card>
        </Section>
      )}
      {alerting ? <Alerts data={data} onClose={() => setAlerting(false)} /> : null}
      <ConfirmSheet
        open={cancelling !== null}
        title={t.stocks.cancel}
        body={
          cancelling === null
            ? ''
            : t.stocks.orderLine(count(cancelling.filled), count(cancelling.shares))
        }
        action={t.stocks.cancel}
        onConfirm={async () => {
          if (cancelling === null) return;
          await act.run(
            `cancel-order:${cancelling.id}`,
            () => api('cancelOrder', { params: { id: cancelling.id } }),
            { touch: STOCK_TOUCH, done: t.stocks.cancelled },
          );
          setCancelling(null);
        }}
        onClose={() => setCancelling(null)}
      />
    </View>
  );
}

function Chart({ id, name }: { readonly id: string; readonly name: string }) {
  const { width, margin } = useLayout();
  const [range, setRange] = useState<Range>('day');
  const query = useRead('stockChart', { params: { id }, query: { range } }, { every: 60_000 });
  return (
    <Card>
      <View style={styles.chart}>
        <Load query={query}>
          {(chart) =>
            chart.enough ? (
              <PriceLine
                points={chart.points.map(({ closeMinor }) => Number(closeMinor))}
                width={width - margin * 2 - 34}
                height={150}
                label={t.stocks.chartOf(name)}
              />
            ) : (
              <Txt c="inkSoft" center style={styles.none}>
                {t.stocks.noTrades}
              </Txt>
            )
          }
        </Load>
        <Segments<Range>
          label={t.stocks.price}
          value={range}
          onChange={setRange}
          options={(['day', 'week', 'month', 'year'] as const).map((value) => ({
            value,
            label: t.stocks.ranges[value],
          }))}
        />
      </View>
    </Card>
  );
}

/** عمق السوق: كل مستوى سعر وكميته، والشريط خلفه نسبته من أكبر مستوى. */
function Book({ data }: { readonly data: StockDetailsDto }) {
  const { bids, asks } = data.book;
  if (bids.length === 0 && asks.length === 0) {
    return (
      <Section title={t.stocks.book}>
        <Txt c="inkSoft">{t.stocks.noDepth}</Txt>
      </Section>
    );
  }
  const top = Math.max(1, ...[...bids, ...asks].map(({ shares }) => Number(shares)));
  const side = (levels: typeof bids, tone: string, label: string) => (
    <View style={styles.grow}>
      <Txt v="label" w="semibold" c="inkSoft">
        {label}
      </Txt>
      {levels.slice(0, 5).map((level) => (
        <View
          key={level.priceMinor}
          accessible
          accessibilityLabel={`${label}، ${money(level.priceMinor, data.stock.currency)}، ${t.stocks.shares(count(level.shares))}${level.mine ? `، ${t.stocks.mineLevel}` : ''}`}
          style={styles.level}
        >
          <View
            style={[
              styles.depth,
              { width: `${(Number(level.shares) / top) * 100}%`, backgroundColor: tone },
            ]}
          />
          <Txt v="label" w="bold" c="inkStrong">
            {money(level.priceMinor, data.stock.currency)}
          </Txt>
          <Txt v="label" c="inkSoft">
            {`${count(level.shares)}${level.mine ? ` (${t.stocks.mineLevel})` : ''}`}
          </Txt>
        </View>
      ))}
    </View>
  );
  return (
    <Section title={t.stocks.book}>
      <Card>
        <View style={styles.book}>
          {side(bids, colors.mint, t.stocks.bids)}
          {side(asks, colors.warningSoft, t.stocks.asks)}
        </View>
      </Card>
    </Section>
  );
}

function Reports({ data }: { readonly data: StockDetailsDto }) {
  const show = (minor: string) => money(minor, data.stock.currency);
  const last = data.reports[0];
  const now = useServerNow();
  return (
    <Section title={t.stocks.reports}>
      {last === undefined ? (
        <Txt c="inkSoft">{t.stocks.noReports}</Txt>
      ) : (
        <>
          <Card>
            <Detail
              label={t.stocks.reportNo(last.no)}
              value={`${dateOnly(last.from)} - ${dateOnly(last.to)}`}
            />
            <Detail label={t.stocks.revenue} value={show(last.revenueMinor)} />
            <Detail label={t.stocks.profit} value={show(last.profitMinor)} strong />
            {last.assetsMinor === null ? null : (
              <Detail label={t.stocks.assets} value={show(last.assetsMinor)} />
            )}
            {last.debtMinor === null ? null : (
              <Detail label={t.stocks.debt} value={show(last.debtMinor)} />
            )}
            <Detail label={t.stocks.dividend} value={show(last.dividendMinor)} last />
          </Card>
          {data.reports.length < 2 ? null : (
            <Card>
              {data.reports.slice(1, 6).map((report, index, all) => (
                <Detail
                  key={report.no}
                  label={`${t.stocks.reportNo(report.no)}، ${dateOnly(report.to)}`}
                  value={show(report.profitMinor)}
                  last={index === all.length - 1}
                />
              ))}
            </Card>
          )}
        </>
      )}
      {data.dividends.length === 0 ? null : (
        <Card>
          {data.dividends.map((dividend, index) => (
            <Detail
              key={dividend.id}
              label={`${t.stocks.dividend}، ${t.stocks.recordAt(when(dividend.recordAt, now))}`}
              value={
                dividend.myMinor === '0'
                  ? t.stocks.dividendStatus[dividend.status]
                  : t.stocks.toYou(show(dividend.myMinor))
              }
              last={index === data.dividends.length - 1}
            />
          ))}
        </Card>
      )}
    </Section>
  );
}

function Alerts({
  data,
  onClose,
}: {
  readonly data: StockDetailsDto;
  readonly onClose: () => void;
}) {
  const act = useAct();
  const [direction, setDirection] = useState<'above' | 'below'>('above');
  const price = useAmount(data.stock.currency, BigInt(data.stock.lastMinor));
  const params = { id: data.stock.id };
  const add = async () => {
    if (price.minor === null) return;
    const body = { direction, priceMinor: price.minor.toString() };
    const done = await act.run(
      `alert:${JSON.stringify(body)}`,
      () => api('addStockAlert', { params, body }),
      { touch: ['stocks'], done: t.stocks.alertAdded, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="alert-sheet"
      title={t.stocks.alert}
      onClose={onClose}
      busy={act.busy === `alert:${direction}`}
      error={act.error}
      action={{
        label: t.stocks.addAlert,
        disabled: price.minor === null,
        onPress: () => void add(),
      }}
    >
      <Segments<'above' | 'below'>
        label={t.stocks.alertWhen}
        value={direction}
        onChange={setDirection}
        options={[
          { value: 'above', label: t.stocks.above },
          { value: 'below', label: t.stocks.below },
        ]}
      />
      <MoneyField testID="alert-price" label={t.stocks.alertPrice} input={price} />
      {data.alerts.length === 0 ? null : (
        <Card>
          {data.alerts.map((alert, index) => (
            <Detail
              key={alert.id}
              label={t.stocks.alertLine(
                t.stocks[alert.direction],
                money(alert.priceMinor, data.stock.currency),
              )}
              last={index === data.alerts.length - 1}
            >
              {alert.firedAt === null ? null : <Tag text={t.stocks.alertFired} />}
              <IconButton
                icon="trash"
                size={20}
                label={t.stocks.removeAlert}
                onPress={() =>
                  void act.run(
                    `remove-alert:${alert.id}`,
                    () => api('removeStockAlert', { params: { id: alert.id } }),
                    { touch: ['stocks'], done: t.stocks.alertRemoved },
                  )
                }
              />
            </Detail>
          ))}
        </Card>
      )}
    </ActionSheet>
  );
}

/** ورقة الأمر: الأثر والرسوم محسوبة على الخادم من العمق الحالي قبل الإرسال. */
function OrderSheet({
  data,
  side,
  onClose,
}: {
  readonly data: StockDetailsDto;
  readonly side: Side;
  readonly onClose: () => void;
}) {
  const router = useRouter();
  const act = useAct();
  const { stock } = data;
  const [kind, setKind] = useState<'market' | 'limit'>(
    data.session.open && stock.traded ? 'market' : 'limit',
  );
  const [text, setText] = useState('10');
  const price = useAmount(stock.currency, BigInt(stock.lastMinor));
  const [days, setDays] = useState(data.orderDays[0] ?? 1);
  const companies = useRead('companies', {});
  const firms = (companies.data?.companies ?? []).filter(
    ({ status, role, currency }) =>
      status === 'active' && currency === stock.currency && (role === 'owner' || role === 'ceo'),
  );
  const [who, setWho] = useState('me');
  const shares = wholeNumber(text);
  const show = (minor: string) => money(minor, stock.currency);
  const ready = shares !== null && (kind === 'market' || price.minor !== null);
  const body = {
    side,
    kind,
    shares: String(shares ?? 1),
    ...(kind === 'limit' ? { limitMinor: (price.minor ?? 1n).toString(), days } : {}),
    ...(who === 'me' ? {} : { companyId: who }),
  };
  const params = { id: stock.id };
  const preview = usePreview('previewOrder', { params, body }, ready);
  const effect = ready ? preview.data : undefined;
  const send = async () => {
    const done = await act.run(
      `order:${JSON.stringify(body)}`,
      (options) => api('placeOrder', { params, body }, options),
      {
        touch: STOCK_TOUCH,
        done: (result) => (result.status === 'filled' ? t.stocks.filled : t.stocks.sent[side]),
        inline: true,
      },
    );
    if (done !== undefined) onClose();
  };
  const missing = preview.error !== null && preview.data === undefined;
  return (
    <ActionSheet
      open
      testID="order-sheet"
      title={t.stocks.order(side === 'buy' ? t.stocks.buy : t.stocks.sell, stock.name)}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: t.stocks.send[side],
        disabled: !ready || effect === undefined || effect.problem !== null,
        onPress: () => void send(),
      }}
    >
      {firms.length === 0 ? null : (
        <Segments
          label={t.stocks.asWho}
          value={who}
          onChange={setWho}
          options={[
            { value: 'me', label: t.stocks.me },
            ...firms.map(({ id, name }) => ({ value: id, label: name })),
          ]}
        />
      )}
      <Segments<'market' | 'limit'>
        label={t.stocks.kind}
        value={kind}
        onChange={setKind}
        options={[
          { value: 'market', label: t.stocks.market },
          { value: 'limit', label: t.stocks.limit },
        ]}
      />
      <Txt v="label" c="inkSoft">
        {kind === 'market' ? t.stocks.marketHint : t.stocks.limitHint}
      </Txt>
      <Field
        testID="order-shares"
        label={t.stocks.quantity}
        latin
        inputMode="numeric"
        value={text}
        onChangeText={(next) => setText(next.replaceAll(/[^\d]/g, '').slice(0, 9))}
      />
      {kind === 'limit' ? (
        <>
          <MoneyField
            testID="order-price"
            label={t.stocks.limitPrice}
            input={price}
            hint={`${t.stocks.limits}: ${show(data.band.lowMinor)} - ${show(data.band.highMinor)}`}
          />
          <Segments
            label={t.stocks.duration}
            value={String(days)}
            onChange={(next) => setDays(Number(next))}
            options={data.orderDays.map((value) => ({
              value: String(value),
              label: `${value} ${t.stocks.days}`,
            }))}
          />
        </>
      ) : null}
      {missing ? (
        <Notice tone="warning" text={messageOf(preview.error)}>
          {stock.currency === 'SAR' ? null : (
            <Button
              kind="secondary"
              label={t.fx.openAccount}
              onPress={() => {
                onClose();
                router.push('/bank/fx');
              }}
            />
          )}
        </Notice>
      ) : null}
      {effect === undefined ? null : (
        <>
          <Card>
            <Detail
              label={t.stocks.expected}
              value={t.stocks.shares(count(effect.expected.shares))}
            />
            {effect.expected.averageMinor === null ? null : (
              <Detail label={t.stocks.average} value={show(effect.expected.averageMinor)} />
            )}
            <Detail label={t.stocks.capPrice[side]} value={show(effect.capMinor)} />
            <Detail
              label={`${t.stocks.brokerFee} (${bps(data.fees.brokerBps)})`}
              value={show(effect.fees.brokerMinor)}
            />
            <Detail
              label={`${t.stocks.bankFee} (${bps(data.fees.bankBps)})`}
              value={show(effect.fees.bankMinor)}
            />
            <Detail
              testID="order-cash"
              label={side === 'buy' ? t.stocks.held : t.stocks.receive}
              value={show(effect.cashMinor)}
              strong
            />
            <Detail label={t.stocks.after} value={show(effect.availableAfterMinor)} />
            <Detail
              label={t.stocks.sharesAfter}
              value={`${count(effect.sharesAfter)} (${percent(effect.ownershipPpm, 2)})`}
              last
            />
          </Card>
          {effect.warnings.map((warning) => (
            <Notice key={warning} tone="warning" text={warning} />
          ))}
          {effect.problem === null ? null : <Notice tone="danger" text={effect.problem} />}
        </>
      )}
      <Txt v="caption" c="inkSoft">
        {CURRENCIES[stock.currency].nameAr}
      </Txt>
    </ActionSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  head: { gap: space.sm },
  price: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' },
  pair: { flexDirection: 'row', gap: space.sm },
  grow: { flex: 1 },
  chart: { gap: space.md, paddingVertical: 14 },
  none: { paddingVertical: 44 },
  book: { flexDirection: 'row', gap: space.md, paddingVertical: 12 },
  level: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    minHeight: 34,
    paddingHorizontal: 6,
    borderRadius: 6,
    overflow: 'hidden',
    marginTop: 4,
    flexWrap: 'wrap',
  },
  depth: { position: 'absolute', start: 0, top: 0, bottom: 0, borderRadius: 6 },
});

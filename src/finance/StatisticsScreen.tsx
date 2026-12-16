import React, { memo, useMemo } from 'react';
import { FlatList, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import type { AppStyles, Task } from '../../App';
import type { Expense, ShoppingItem } from '../home/types';
import { calculateYearlyStatistics, type StatisticsBasis, type StatisticsYear } from './statistics';

type DisplayProps = {
  styles: AppStyles;
  colors: { accent: string; accent2: string };
  formatAmount: (amount: number) => string;
};

type Props = DisplayProps & {
  active: boolean;
  tasks: Task[];
  expenses: Expense[];
  shoppingItems: ShoppingItem[];
  today: Date;
  statisticsBasis: StatisticsBasis;
  setStatisticsBasis: (basis: StatisticsBasis) => void;
  header: React.ReactElement;
  months: string[];
};

// A háttérben az utolsó lista marad a helyén. Visszalépéskor az aktuális
// adatok érkeznek, változatlan bemenetnél az összesítés is megmarad.
export default memo(function StatisticsScreen({
  active, tasks, expenses, shoppingItems, today, statisticsBasis, setStatisticsBasis, header, months, ...display
}: Props) {
  const {styles} = display;
  const years = useMemo(() => active
    ? calculateYearlyStatistics(tasks, expenses, shoppingItems, statisticsBasis, today)
    : [], [active, tasks, expenses, shoppingItems, statisticsBasis, today]);

  if (!active) return null;
  return (
    <SafeAreaView style={styles.container}>
      <FlatList
        data={years}
        keyExtractor={item => String(item.year)}
        contentContainerStyle={styles.scroll}
        initialNumToRender={2}
        maxToRenderPerBatch={2}
        windowSize={5}
        ListHeaderComponent={(
          <View style={{gap: 14}}>
            {header}
            <View style={styles.card}>
              <Text style={styles.label}>Statisztikai nézet</Text>
              <View style={[styles.chipRow, styles.chipRowWrap]}>
                <TouchableOpacity
                  accessibilityRole="radio"
                  accessibilityState={{ checked: statisticsBasis === 'dueDate' }}
                  style={[styles.chipSmall, statisticsBasis === 'dueDate' && styles.chipSmallActive]}
                  onPress={() => setStatisticsBasis('dueDate')}
                >
                  <Text style={[styles.chipSmallText, statisticsBasis === 'dueDate' && styles.chipSmallTextActive]}>
                    Esedékesség szerint
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  accessibilityRole="radio"
                  accessibilityState={{ checked: statisticsBasis === 'coveragePeriod' }}
                  style={[styles.chipSmall, statisticsBasis === 'coveragePeriod' && styles.chipSmallActive]}
                  onPress={() => setStatisticsBasis('coveragePeriod')}
                >
                  <Text style={[styles.chipSmallText, statisticsBasis === 'coveragePeriod' && styles.chipSmallTextActive]}>
                    Lefedett időszak szerint
                  </Text>
                </TouchableOpacity>
              </View>
              <Text style={styles.cardMeta}>
                {statisticsBasis === 'dueDate'
                  ? 'A fizetések az esedékességük hónapjában szerepelnek, az előre rendezettek is.'
                  : 'A díjak a megadott időszakokra oszlanak. Ismétlődéskor az időszak is tovább lép.'}
              </Text>
            </View>
          </View>
        )}
        ListEmptyComponent={(
          <View style={styles.emptyCard}>
            <Text style={styles.cardTitle}>Nincs adat</Text>
            <Text style={styles.cardMeta}>Rögzíts költést vagy fizetési teendőt a statisztika megjelenítéséhez.</Text>
          </View>
        )}
        renderItem={({item}) => <YearCard yearData={item} months={months} {...display} />}
      />
    </SafeAreaView>
  );
}, (_previous, next) => !next.active);

const YearCard = memo(function YearCard({
  yearData, months, ...display
}: DisplayProps & { yearData: StatisticsYear; months: string[] }) {
  const { styles, formatAmount } = display;
  return (
    <View style={styles.yearSection}>
      <Text style={styles.yearTitle}>{yearData.year}</Text>

      {/* Éves összesen */}
      <View style={styles.yearTotalCard}>
        <Text style={styles.yearTotalLabel}>Tényleges kiadás összesen:</Text>
        <Text style={styles.yearTotalValue}>{formatAmount(yearData.paidTotal)}</Text>
        <Text style={styles.cardMeta}>
          Ebből rögzített költés: {formatAmount(yearData.recordedExpenseTotal)} · bevásárlólista: {formatAmount(yearData.shoppingTotal)}
        </Text>
      </View>
      <View style={[styles.yearTotalCard, styles.yearPlannedCard]}>
        <Text style={styles.yearTotalLabel}>Tervezett összesen:</Text>
        <Text style={[styles.yearTotalValue, styles.yearPlannedValue]}>
          {formatAmount(yearData.plannedTotal)}
        </Text>
      </View>

      <StatisticsComparisonSection
        {...display}
        title="Havi összehasonlítás"
        paidData={yearData.paidMonths.map((amount, idx) => ({
          label: months[idx],
          amount,
        }))}
        plannedData={yearData.plannedMonths.map((amount, idx) => ({
          label: months[idx],
          amount,
        }))}
      />

      <StatisticsComparisonSection
        {...display}
        title="Negyedéves összehasonlítás"
        paidData={yearData.paidQuarters.map((amount, idx) => ({
          label: `Q${idx + 1}`,
          amount,
        }))}
        plannedData={yearData.plannedQuarters.map((amount, idx) => ({
          label: `Q${idx + 1}`,
          amount,
        }))}
      />

      <StatisticsComparisonSection
        {...display}
        title="Féléves összehasonlítás"
        paidData={yearData.paidHalves.map((amount, idx) => ({
          label: `H${idx + 1}`,
          amount,
        }))}
        plannedData={yearData.plannedHalves.map((amount, idx) => ({
          label: `H${idx + 1}`,
          amount,
        }))}
      />
    </View>
  );
});

function StatisticsComparisonSection({
  styles, colors, formatAmount,
  title,
  paidData,
  plannedData,
}: DisplayProps & {
  title: string;
  paidData: Array<{ label: string; amount: number }>;
  plannedData: Array<{ label: string; amount: number }>;
}) {
  const visibleData = paidData
    .map((paidItem, index) => ({
      label: paidItem.label,
      paidAmount: Number.isFinite(paidItem.amount) ? paidItem.amount : 0,
      plannedAmount: Number.isFinite(plannedData[index]?.amount) ? plannedData[index].amount : 0,
    }))
    .filter((item) => item.paidAmount > 0 || item.plannedAmount > 0);
  if (visibleData.length === 0) return null;
  const maxAmount = Math.max(
    ...visibleData.flatMap((item) => [item.paidAmount, item.plannedAmount]),
    1
  );

  return (
    <View style={styles.statisticsSection}>
      <View style={styles.statisticsSectionHeader}>
        <Text style={styles.statisticsTitle}>{title}</Text>
        <View style={styles.statisticsLegend}>
          <View style={styles.statisticsLegendItem}>
            <View style={[styles.statisticsLegendDot, styles.statisticsLegendDotPaid]} />
            <Text style={styles.statisticsLegendText}>Tény</Text>
          </View>
          <View style={styles.statisticsLegendItem}>
            <View style={[styles.statisticsLegendDot, styles.statisticsLegendDotPlanned]} />
            <Text style={styles.statisticsLegendText}>Terv</Text>
          </View>
        </View>
      </View>
      {visibleData.map((item) => (
        <View key={item.label} style={styles.statisticsItem}>
          <Text style={styles.statisticsPeriodLabel}>{item.label}</Text>
          <View style={styles.statisticsSeriesHeader}>
            <Text style={styles.statisticsSeriesLabel}>Tény</Text>
            <Text style={styles.statisticsItemAmount}>{formatAmount(item.paidAmount)}</Text>
          </View>
          <View style={styles.statisticsBarContainer}>
            <LinearGradient
              colors={['#2dd4bf', colors.accent]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={[
                styles.statisticsBar,
                { width: `${(item.paidAmount / maxAmount) * 100}%` },
              ]}
            />
          </View>
          <View style={styles.statisticsSeriesHeader}>
            <Text style={styles.statisticsSeriesLabel}>Terv</Text>
            <Text style={[styles.statisticsItemAmount, styles.statisticsPlannedAmount]}>
              {formatAmount(item.plannedAmount)}
            </Text>
          </View>
          <View style={styles.statisticsBarContainer}>
            <LinearGradient
              colors={['#38bdf8', colors.accent2]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={[
                styles.statisticsBar,
                { width: `${(item.plannedAmount / maxAmount) * 100}%` },
              ]}
            />
          </View>
        </View>
      ))}
    </View>
  );
}

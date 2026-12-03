import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Switch } from 'react-native';
import {
  Bus,
  Radio,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Activity,
} from 'lucide-react-native';
import { BUS_STATUS } from '../utils/busTrafficInference';

const STATUS_BADGE_CONFIG = {
  [BUS_STATUS.CROSSING_GREEN]: {
    label: '100% VERDE',
    bg: 'rgba(34, 197, 94, 0.2)',
    border: '#22c55e',
    text: '#4ade80',
  },
  [BUS_STATUS.QUEUE_RELEASE]: {
    label: 'START VERDE',
    bg: 'rgba(34, 197, 94, 0.18)',
    border: '#22c55e',
    text: '#4ade80',
  },
  [BUS_STATUS.STOP_DEPARTURE]: {
    label: 'PLECARE STAȚIE',
    bg: 'rgba(16, 185, 129, 0.18)',
    border: '#10b981',
    text: '#34d399',
  },
  [BUS_STATUS.APPROACHING_GREEN]: {
    label: 'POSIBIL VERDE',
    bg: 'rgba(56, 189, 248, 0.15)',
    border: '#38bdf8',
    text: '#38bdf8',
  },
  [BUS_STATUS.STOPPED_RED]: {
    label: 'OPRIT (ROȘU)',
    bg: 'rgba(239, 68, 68, 0.18)',
    border: '#ef4444',
    text: '#f87171',
  },
  [BUS_STATUS.IN_BUS_STOP]: {
    label: 'ÎN STAȚIE',
    bg: 'rgba(245, 158, 11, 0.16)',
    border: '#f59e0b',
    text: '#fbbf24',
  },
  [BUS_STATUS.EXITING]: {
    label: 'IEȘIRE',
    bg: 'rgba(100, 116, 139, 0.2)',
    border: '#64748b',
    text: '#94a3b8',
  },
  [BUS_STATUS.UNMAPPED_CORRIDOR]: {
    label: 'ALT CORIDOR',
    bg: 'rgba(100, 116, 139, 0.16)',
    border: '#475569',
    text: '#94a3b8',
  },
};

export default function LiveBusSyncCard({
  intersection,
  isRealTime,
  busSync,
}) {
  if (!intersection || !busSync) return null;

  const intId = intersection.id;
  const nearbyBuses = intId === 'int2' ? busSync.nearbyInt2 : busSync.nearbyInt1;
  const estimate = intId === 'int2' ? busSync.estimateInt2 : busSync.estimateInt1;
  const lastApplied = busSync.lastAutoApplyInfo?.[intId];
  const intEvents = (busSync.recentEvents || []).filter((e) => e.intId === intId).slice(0, 4);

  const lastFetchText = busSync.lastFetchMs
    ? new Date(busSync.lastFetchMs).toLocaleTimeString('ro-RO', { hour12: false })
    : '--:--:--';

  const confidence = estimate?.confidence || 0;
  const confidenceColor =
    confidence >= 70 ? '#22c55e' : confidence >= 45 ? '#f59e0b' : '#38bdf8';

  return (
    <View style={styles.card}>
      {/* Antet card autobuze live */}
      <View style={styles.headerRow}>
        <View style={styles.titleLeft}>
          <View style={styles.iconBadge}>
            <Bus size={15} color="#38bdf8" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>Sincronizare Autobuze LIVE</Text>
            <Text style={styles.subtitle}>
              live.transportlocal.ro • {busSync.totalLiveBuses} autobuze • {lastFetchText}
            </Text>
          </View>
        </View>

        <TouchableOpacity
          style={styles.refreshBtn}
          onPress={busSync.forceRefreshNow}
          disabled={busSync.isPolling}
        >
          <RefreshCw
            size={14}
            color={busSync.isPolling ? '#64748b' : '#38bdf8'}
          />
        </TouchableOpacity>
      </View>

      {/* Comutator Auto-Refresh Semafor */}
      <View style={styles.autoSyncRow}>
        <View style={{ flex: 1, paddingRight: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Radio
              size={12}
              color={busSync.autoSyncEnabled && isRealTime ? '#22c55e' : '#94a3b8'}
              style={{ marginRight: 6 }}
            />
            <Text style={styles.autoSyncTitle}>
              Reîmprospătare automată semafor
            </Text>
          </View>
          <Text style={styles.autoSyncSub}>
            {!isRealTime
              ? 'Disponibil doar în modul „Timp Real (Ceas Telefon)”.'
              : busSync.autoSyncEnabled
              ? 'Corectează automat faza când un autobuz trece prin intersecție sau pleacă de la roșu.'
              : 'Doar monitorizare (poți aplica manual sincronizarea mai jos).'}
          </Text>
        </View>

        <Switch
          value={busSync.autoSyncEnabled}
          onValueChange={busSync.setAutoSyncEnabled}
          trackColor={{ false: '#334155', true: '#15803d' }}
          thumbColor={busSync.autoSyncEnabled ? '#22c55e' : '#94a3b8'}
        />
      </View>

      {/* Mesaj eroare rețea / CORS */}
      {busSync.fetchError && (
        <View style={styles.errorBox}>
          <AlertTriangle size={14} color="#f59e0b" style={{ marginRight: 8 }} />
          <Text style={styles.errorText}>{busSync.fetchError}</Text>
        </View>
      )}

      {/* Bară Încredere Estimator Bayesian & Acțiuni */}
      <View style={styles.estimatorBox}>
        <View style={styles.estimatorTop}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Activity size={13} color={confidenceColor} style={{ marginRight: 5 }} />
            <Text style={styles.estimatorLabel}>
              Încredere estimator ({estimate?.eventCount || 0} detecții):
            </Text>
          </View>
          <Text style={[styles.estimatorPct, { color: confidenceColor }]}>
            {confidence}%
          </Text>
        </View>

        <View style={styles.progressTrack}>
          <View
            style={[
              styles.progressFill,
              { width: `${confidence}%`, backgroundColor: confidenceColor },
            ]}
          />
        </View>

        {lastApplied && (
          <View style={styles.appliedBanner}>
            <CheckCircle2 size={13} color="#22c55e" style={{ marginRight: 6 }} />
            <Text style={styles.appliedText}>
              Ultima actualizare ({lastApplied.timeStr}): {lastApplied.reasonRo}
            </Text>
          </View>
        )}

        <View style={styles.actionRow}>
          {isRealTime && confidence > 0 && (
            <TouchableOpacity
              style={styles.applyBtn}
              onPress={() => busSync.applyManualBusEstimate(intId)}
            >
              <Text style={styles.applyBtnText}>
                Aplică acum ({estimate.deltaFromCurrentSec >= 0 ? `+${estimate.deltaFromCurrentSec}s` : `${estimate.deltaFromCurrentSec}s`})
              </Text>
            </TouchableOpacity>
          )}

          {estimate?.eventCount > 0 && (
            <TouchableOpacity
              style={styles.clearBtn}
              onPress={() => busSync.resetBusEstimator(intId)}
            >
              <RotateCcw size={11} color="#cbd5e1" style={{ marginRight: 4 }} />
              <Text style={styles.clearBtnText}>Reset istoric</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* Lista autobuzelor în raza de 220m */}
      <View style={styles.sectionBlock}>
        <Text style={styles.sectionTitle}>
          Autobuze lângă {intersection.shortName} (rază 220m): {nearbyBuses.length}
        </Text>

        {nearbyBuses.length === 0 ? (
          <Text style={styles.emptyText}>
            Momentan nu este niciun autobuz în raza de 220m. Monitorizăm în timp real la fiecare 3s.
          </Text>
        ) : (
          nearbyBuses.map((bus) => {
            const badge =
              STATUS_BADGE_CONFIG[bus.status] ||
              STATUS_BADGE_CONFIG[BUS_STATUS.UNMAPPED_CORRIDOR];

            return (
              <View key={bus.vehicleId} style={styles.busRow}>
                <View style={styles.busRoutePill}>
                  <Text style={styles.busRouteText}>L{bus.route}</Text>
                </View>

                <View style={{ flex: 1, marginHorizontal: 8 }}>
                  <View style={styles.busMetaTop}>
                    <Text style={styles.busIdText}>{bus.vehicleId}</Text>
                    <Text style={styles.busMetrics}>
                      {bus.distanceMeters}m • {Math.round(bus.speedKmh)} km/h
                    </Text>
                  </View>
                  <Text style={styles.busReason} numberOfLines={2}>
                    {bus.reasonRo}
                  </Text>
                </View>

                <View
                  style={[
                    styles.statusBadge,
                    { backgroundColor: badge.bg, borderColor: badge.border },
                  ]}
                >
                  <Text style={[styles.statusBadgeText, { color: badge.text }]}>
                    {badge.label}
                  </Text>
                </View>
              </View>
            );
          })
        )}
      </View>

      {/* Ultimele evenimente relevante */}
      {intEvents.length > 0 && (
        <View style={styles.eventsBlock}>
          <Text style={styles.eventsTitle}>Ultimele declanșări semafor:</Text>
          {intEvents.map((ev) => (
            <Text key={ev.id} style={styles.eventLine} numberOfLines={2}>
              • [{ev.timeStr}] L{ev.route} ({ev.vehicleId}): {ev.reasonRo}
            </Text>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#131924',
    borderRadius: 14,
    padding: 14,
    marginVertical: 10,
    borderWidth: 1.5,
    borderColor: '#0284c7',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  titleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  iconBadge: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: '#0f172a',
    borderWidth: 1,
    borderColor: '#0284c7',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 10,
  },
  title: {
    color: '#f8fafc',
    fontSize: 14,
    fontWeight: 'bold',
  },
  subtitle: {
    color: '#94a3b8',
    fontSize: 11,
    marginTop: 1,
  },
  refreshBtn: {
    width: 34,
    height: 34,
    borderRadius: 8,
    backgroundColor: '#1e293b',
    borderWidth: 1,
    borderColor: '#334155',
    justifyContent: 'center',
    alignItems: 'center',
  },
  autoSyncRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#0f172a',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: '#1e293b',
    marginBottom: 10,
  },
  autoSyncTitle: {
    color: '#e2e8f0',
    fontSize: 12,
    fontWeight: 'bold',
  },
  autoSyncSub: {
    color: '#94a3b8',
    fontSize: 11,
    marginTop: 2,
    lineHeight: 15,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(245, 158, 11, 0.12)',
    borderColor: '#f59e0b',
    borderWidth: 1,
    borderRadius: 8,
    padding: 8,
    marginBottom: 10,
  },
  errorText: {
    flex: 1,
    color: '#fde68a',
    fontSize: 11,
    lineHeight: 15,
  },
  estimatorBox: {
    backgroundColor: '#0c111c',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: '#1e293b',
    marginBottom: 10,
  },
  estimatorTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  estimatorLabel: {
    color: '#cbd5e1',
    fontSize: 11,
    fontWeight: '600',
  },
  estimatorPct: {
    fontSize: 13,
    fontWeight: 'bold',
  },
  progressTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: '#1e293b',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 3,
  },
  appliedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#1e293b',
  },
  appliedText: {
    flex: 1,
    color: '#86efac',
    fontSize: 11,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 8,
    marginTop: 8,
  },
  applyBtn: {
    backgroundColor: '#0284c7',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 6,
  },
  applyBtnText: {
    color: '#ffffff',
    fontSize: 11,
    fontWeight: 'bold',
  },
  clearBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#1e293b',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#334155',
  },
  clearBtnText: {
    color: '#cbd5e1',
    fontSize: 11,
  },
  sectionBlock: {
    marginTop: 2,
  },
  sectionTitle: {
    color: '#94a3b8',
    fontSize: 11,
    fontWeight: 'bold',
    textTransform: 'uppercase',
    marginBottom: 6,
  },
  emptyText: {
    color: '#64748b',
    fontSize: 12,
    fontStyle: 'italic',
    paddingVertical: 6,
  },
  busRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#0f172a',
    borderRadius: 8,
    padding: 8,
    borderWidth: 1,
    borderColor: '#1e293b',
    marginBottom: 6,
  },
  busRoutePill: {
    minWidth: 42,
    paddingHorizontal: 6,
    paddingVertical: 6,
    borderRadius: 6,
    backgroundColor: '#1d4ed8',
    alignItems: 'center',
  },
  busRouteText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: 'bold',
  },
  busMetaTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  busIdText: {
    color: '#f8fafc',
    fontSize: 12,
    fontWeight: 'bold',
  },
  busMetrics: {
    color: '#38bdf8',
    fontSize: 11,
    fontWeight: '600',
  },
  busReason: {
    color: '#94a3b8',
    fontSize: 11,
    marginTop: 2,
  },
  statusBadge: {
    paddingHorizontal: 7,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    alignItems: 'center',
  },
  statusBadgeText: {
    fontSize: 9,
    fontWeight: 'bold',
  },
  eventsBlock: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#1e293b',
  },
  eventsTitle: {
    color: '#94a3b8',
    fontSize: 11,
    fontWeight: 'bold',
    marginBottom: 4,
  },
  eventLine: {
    color: '#cbd5e1',
    fontSize: 11,
    lineHeight: 16,
    marginBottom: 2,
  },
});

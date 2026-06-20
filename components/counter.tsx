import { useAudioPlayer } from 'expo-audio';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';

// Dial range and behavior thresholds. Real count is allowed past these (negative or > MAX_VALUE);
// only the needle/ticks are clamped to this range visually.
const MIN_VALUE = 0;
const MAX_VALUE = 200;
const START_VALUE = 100; // value shown on first render and after RESET
const REDLINE_VALUE = 160; // ticks/labels at or above this turn red
const HOLD_INITIAL_DELAY = 400; // ms before press-and-hold starts auto-repeating
const HOLD_REPEAT_INTERVAL = 80; // ms between repeated steps while holding

// Gauge geometry: SIZE is the outer diameter, RADIUS is used to position ticks/needle/labels
// relative to the center. ANGLE_MIN/MAX define the 240deg sweep the needle can travel.
const SIZE = 280;
const RADIUS = SIZE / 2;
const ANGLE_MIN = -120;
const ANGLE_MAX = 120;

// Generates [0, 10, 20, ..., 200] — one tick every MINOR_STEP. Ticks divisible by MAJOR_STEP
// get drawn longer/brighter and get a number label.
const MAJOR_STEP = 20;
const MINOR_STEP = 10;
const TICKS = Array.from(
  { length: (MAX_VALUE - MIN_VALUE) / MINOR_STEP + 1 },
  (_, i) => MIN_VALUE + i * MINOR_STEP
);

// Number of smoke puffs in the exhaust effect, and how far apart their loops are staggered
// so they don't all rise in unison.
const SMOKE_COUNT = 5;
const SMOKE_STAGGER = 220;
const SMOKE_DURATION = 1100;

// Pins a value to the dial's visible range so the needle never points past the gauge face,
// even though the real `count` is allowed to go above 200 or below 0.
function clampToGauge(value: number) {
  return Math.min(MAX_VALUE, Math.max(MIN_VALUE, value));
}

// Maps a speed value (0-200) to a rotation angle (-120deg to 120deg) for the needle/ticks/labels.
function valueToAngle(value: number) {
  const ratio = (value - MIN_VALUE) / (MAX_VALUE - MIN_VALUE);
  return ANGLE_MIN + ratio * (ANGLE_MAX - ANGLE_MIN);
}

export function Counter() {
  const [count, setCount] = useState(START_VALUE);
  const holdTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdInterval = useRef<ReturnType<typeof setInterval> | null>(null);

  // Throttle "rev" blip played on every +/- step (tap or repeat tick), and a sustained
  // high-rev engine loop played only while overspeeding. Both are short clips trimmed from
  // a royalty-free motorcycle sound effect (assets/sounds/rev.mp3, redline.mp3).
  const revPlayer = useAudioPlayer(require('../assets/sounds/rev.mp3'));
  const redlinePlayer = useAudioPlayer(require('../assets/sounds/redline.mp3'));

  useEffect(() => {
    redlinePlayer.loop = true;
  }, [redlinePlayer]);

  const playRev = useCallback(() => {
    revPlayer.seekTo(0);
    revPlayer.play();
  }, [revPlayer]);

  // Called on button release: cancels both the delayed-repeat timer and the repeat interval
  // so holding then releasing doesn't leave a runaway interval still firing.
  const stopHold = useCallback(() => {
    if (holdTimeout.current) {
      clearTimeout(holdTimeout.current);
      holdTimeout.current = null;
    }
    if (holdInterval.current) {
      clearInterval(holdInterval.current);
      holdInterval.current = null;
    }
  }, []);

  // Called on button press: applies one step immediately (so a quick tap still registers),
  // then after HOLD_INITIAL_DELAY starts repeating the step every HOLD_REPEAT_INTERVAL
  // for as long as the button stays held. Each step also plays the throttle-rev sound.
  const startHold = useCallback(
    (step: number) => {
      setCount((c) => c + step);
      playRev();
      holdTimeout.current = setTimeout(() => {
        holdInterval.current = setInterval(() => {
          setCount((c) => c + step);
          playRev();
        }, HOLD_REPEAT_INTERVAL);
      }, HOLD_INITIAL_DELAY);
    },
    [playRev]
  );

  // True only when speed exceeds the dial's max — going negative never counts as overspeed.
  const isOverspeed = count > MAX_VALUE;
  const needleAngle = valueToAngle(clampToGauge(count));

  // shakeX is the horizontal offset animated back and forth to create the "vibrating" effect.
  const shakeX = useRef(new Animated.Value(0)).current;
  const shakeLoop = useRef<Animated.CompositeAnimation | null>(null);

  // Each smoke puff's progress (0 -> 1) drives its rise/fade/scale; smokeLoops holds the
  // running Animated.loop for each puff so they can be stopped cleanly.
  const smokeProgress = useRef(Array.from({ length: SMOKE_COUNT }, () => new Animated.Value(0))).current;
  const smokeLoops = useRef<(Animated.CompositeAnimation | null)[]>([]);

  // Starts/stops the shake loop, the redline engine loop, and the smoke puffs together
  // whenever overspeed state changes, instead of running on every render — keeps exactly
  // one animation/sound loop alive per effect at a time.
  useEffect(() => {
    if (isOverspeed) {
      shakeLoop.current = Animated.loop(
        Animated.sequence([
          Animated.timing(shakeX, { toValue: -6, duration: 45, useNativeDriver: true }),
          Animated.timing(shakeX, { toValue: 6, duration: 45, useNativeDriver: true }),
          Animated.timing(shakeX, { toValue: -4, duration: 45, useNativeDriver: true }),
          Animated.timing(shakeX, { toValue: 4, duration: 45, useNativeDriver: true }),
        ])
      );
      shakeLoop.current.start();

      redlinePlayer.seekTo(0);
      redlinePlayer.play();

      smokeLoops.current = smokeProgress.map((value, i) => {
        const loop = Animated.loop(
          Animated.sequence([
            Animated.delay(i * SMOKE_STAGGER),
            Animated.timing(value, { toValue: 1, duration: SMOKE_DURATION, useNativeDriver: true }),
            Animated.timing(value, { toValue: 0, duration: 0, useNativeDriver: true }),
          ])
        );
        loop.start();
        return loop;
      });
    } else {
      shakeLoop.current?.stop();
      shakeLoop.current = null;
      shakeX.setValue(0);

      redlinePlayer.pause();

      smokeLoops.current.forEach((loop) => loop?.stop());
      smokeLoops.current = [];
      smokeProgress.forEach((value) => value.setValue(0));
    }

    return () => {
      shakeLoop.current?.stop();
      redlinePlayer.pause();
      smokeLoops.current.forEach((loop) => loop?.stop());
    };
  }, [isOverspeed, shakeX, redlinePlayer, smokeProgress]);

  return (
    <View style={styles.card}>
      <Text style={styles.label}>SPEEDOMETER</Text>

      {/* Smoke puffs: each rises (translateY), fades, and grows (scale) on a loop driven by
          smokeProgress, staggered so they don't all appear at once. Only visible while
          overspeeding (the loops are stopped and reset to 0 otherwise). */}
      <View style={styles.smokeLayer} pointerEvents="none">
        {smokeProgress.map((value, i) => {
          const translateY = value.interpolate({ inputRange: [0, 1], outputRange: [0, -90] });
          const scale = value.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1.8] });
          const opacity = value.interpolate({ inputRange: [0, 0.15, 1], outputRange: [0, 0.55, 0] });
          return (
            <Animated.View
              key={`smoke-${i}`}
              style={[
                styles.smokePuff,
                {
                  left: (i - (SMOKE_COUNT - 1) / 2) * 14,
                  opacity,
                  transform: [{ translateY }, { scale }],
                },
              ]}
            />
          );
        })}
      </View>

      <Animated.View style={[styles.gauge, { transform: [{ translateX: shakeX }] }]}>
        <View style={styles.gaugeFace} />

        {/* Tick marks: each tick is a full-size wrapper rotated around the gauge's center,
            with the actual line pushed out toward the rim via translateY. This avoids needing
            an SVG library to draw a circular dial. */}
        {TICKS.map((t) => {
          const isMajor = t % MAJOR_STEP === 0;
          const isRed = t >= REDLINE_VALUE;
          const angle = valueToAngle(t);
          const tickLength = isMajor ? 18 : 9;

          return (
            <View key={`tick-${t}`} style={[styles.radial, { transform: [{ rotate: `${angle}deg` }] }]}>
              <View
                style={[
                  styles.tick,
                  isMajor && styles.tickMajor,
                  isRed && styles.tickRed,
                  { height: tickLength, transform: [{ translateY: -(RADIUS - tickLength / 2 - 8) }] },
                ]}
              />
            </View>
          );
        })}

        {/* Number labels: same rotate-then-offset trick as the ticks, but the text itself is
            rotated by the opposite angle so it stays upright instead of spinning with the wrapper. */}
        {TICKS.filter((t) => t % MAJOR_STEP === 0).map((t) => {
          const angle = valueToAngle(t);
          const isRed = t >= REDLINE_VALUE;
          return (
            <View key={`label-${t}`} style={[styles.radial, { transform: [{ rotate: `${angle}deg` }] }]}>
              <View style={[styles.labelOffset, { transform: [{ translateY: -(RADIUS - 38) }] }]}>
                <Text style={[styles.tickLabel, isRed && styles.tickLabelRed, { transform: [{ rotate: `${-angle}deg` }] }]}>
                  {t}
                </Text>
              </View>
            </View>
          );
        })}

        {/* Needle: rotated to needleAngle (derived from the clamped count), so it always points
            somewhere on the visible dial even when the real count is off the scale. */}
        <View style={[styles.radial, { transform: [{ rotate: `${needleAngle}deg` }] }]}>
          <View style={styles.needleGlow} />
          <View style={styles.needle} />
        </View>
        <View style={styles.hub} />

        <View style={styles.digitalReadout}>
          <Text style={[styles.count, isOverspeed && styles.countOverspeed]}>{count}</Text>
          <Text style={styles.unit}>km/h</Text>
        </View>
      </Animated.View>

      <View style={styles.row}>
        <Pressable
          style={({ pressed }) => [styles.button, styles.minusButton, pressed && styles.buttonPressed]}
          onPressIn={() => startHold(-1)}
          onPressOut={stopHold}>
          <Text style={styles.buttonText}>-</Text>
        </Pressable>

        <Pressable
          style={({ pressed }) => [styles.button, styles.plusButton, pressed && styles.buttonPressed]}
          onPressIn={() => startHold(1)}
          onPressOut={stopHold}>
          <Text style={styles.buttonText}>+</Text>
        </Pressable>
      </View>

      <Pressable
        style={({ pressed }) => [styles.resetButton, pressed && styles.resetButtonPressed]}
        onPress={() => setCount(START_VALUE)}>
        <Text style={styles.resetText}>RESET</Text>
      </Pressable>
    </View>
  );
}

const ACCENT = '#00E5FF';
const RED = '#FF3B4E';
const BG = '#0B0F14';
const SURFACE = '#121821';
const BORDER = '#1E2A36';

const styles = StyleSheet.create({
  card: {
    backgroundColor: SURFACE,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: BORDER,
    paddingVertical: 32,
    paddingHorizontal: 28,
    alignItems: 'center',
    width: '100%',
    maxWidth: 340,
    shadowColor: ACCENT,
    shadowOpacity: 0.25,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 0 },
    elevation: 8,
  },
  label: {
    color: '#5C7080',
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 4,
    marginBottom: 20,
  },
  smokeLayer: {
    position: 'absolute',
    top: 36,
    alignSelf: 'center',
    width: SIZE,
    height: 90,
    alignItems: 'center',
    zIndex: 2,
  },
  smokePuff: {
    position: 'absolute',
    top: 0,
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: '#C9D6E0',
  },
  gauge: {
    width: SIZE,
    height: SIZE,
    borderRadius: RADIUS,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 24,
  },
  gaugeFace: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: SIZE,
    height: SIZE,
    borderRadius: RADIUS,
    backgroundColor: BG,
    borderWidth: 6,
    borderColor: '#1A2330',
  },
  radial: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: SIZE,
    height: SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tick: {
    width: 3,
    borderRadius: 2,
    backgroundColor: '#3A4A5C',
  },
  tickMajor: {
    width: 4,
    backgroundColor: '#7C95A8',
  },
  tickRed: {
    backgroundColor: RED,
  },
  labelOffset: {
    alignItems: 'center',
  },
  tickLabel: {
    color: '#7C95A8',
    fontSize: 14,
    fontWeight: '700',
  },
  tickLabelRed: {
    color: RED,
  },
  needle: {
    width: 4,
    height: RADIUS * 0.78,
    borderRadius: 2,
    backgroundColor: RED,
    transform: [{ translateY: -(RADIUS * 0.78) / 2 }],
  },
  needleGlow: {
    position: 'absolute',
    width: 10,
    height: RADIUS * 0.78,
    borderRadius: 5,
    backgroundColor: RED,
    opacity: 0.25,
    transform: [{ translateY: -(RADIUS * 0.78) / 2 }],
  },
  hub: {
    position: 'absolute',
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#D8E6F0',
    borderWidth: 2,
    borderColor: '#7C95A8',
  },
  digitalReadout: {
    position: 'absolute',
    bottom: SIZE * 0.22,
    alignItems: 'center',
  },
  count: {
    color: '#F5FAFF',
    fontSize: 44,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    textShadowColor: ACCENT,
    textShadowRadius: 14,
    textShadowOffset: { width: 0, height: 0 },
  },
  countOverspeed: {
    color: RED,
    textShadowColor: RED,
  },
  unit: {
    color: '#5C7080',
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 2,
    marginTop: 2,
  },
  row: {
    flexDirection: 'row',
    gap: 20,
    marginBottom: 24,
  },
  button: {
    width: 64,
    height: 64,
    borderRadius: 18,
    backgroundColor: BG,
    borderWidth: 1,
    borderColor: BORDER,
    alignItems: 'center',
    justifyContent: 'center',
  },
  minusButton: {
    borderColor: '#3A2230',
  },
  plusButton: {
    borderColor: '#1F3A35',
  },
  buttonPressed: {
    backgroundColor: '#1A2230',
    borderColor: ACCENT,
  },
  buttonText: {
    color: ACCENT,
    fontSize: 30,
    fontWeight: '600',
    lineHeight: 32,
  },
  resetButton: {
    paddingVertical: 12,
    paddingHorizontal: 28,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: BORDER,
    backgroundColor: 'transparent',
  },
  resetButtonPressed: {
    borderColor: ACCENT,
    backgroundColor: 'rgba(0, 229, 255, 0.08)',
  },
  resetText: {
    color: '#7C95A8',
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 2,
  },
});

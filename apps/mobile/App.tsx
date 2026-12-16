import { uuid } from 'expo';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as SecureStore from 'expo-secure-store';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Alert,
  AppState,
  BackHandler,
  Keyboard,
  KeyboardAvoidingView,
  LayoutAnimation,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
  useColorScheme,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import WebView from 'react-native-webview';
import {
  isPhonePage,
  isUuid,
  makeForward,
  maxForwards,
  maxLabel,
  phoneUrl,
  pushRequest,
  readForwards,
  validInput,
  type Forward,
} from './forward';

const storageKey = 'hive.forwards.v1';
const project = Constants.expoConfig?.extra?.eas?.projectId;
const projectId =
  isUuid(project) &&
  Constants.executionEnvironment !== ExecutionEnvironment.StoreClient &&
  (Platform.OS === 'ios' || Platform.OS === 'android')
    ? project
    : undefined;

function useColors() {
  return useColorScheme() === 'light'
    ? {
        paper: '#fcfcfb',
        panel: '#f2f2ef',
        ink: '#1f2021',
        muted: '#5d6167',
        line: '#15192320',
        gold: '#89580a',
        danger: '#b33430',
      }
    : {
        paper: '#141519',
        panel: '#1e2025',
        ink: '#f2f2f3',
        muted: '#a6abb6',
        line: '#ffffff19',
        gold: '#ffd068',
        danger: '#ff9d98',
      };
}

function useTransition() {
  const reduced = useRef(true);
  useEffect(() => {
    const update = (value: boolean) => {
      reduced.current = value;
    };
    void AccessibilityInfo.isReduceMotionEnabled()
      .then(update)
      .catch(() => {});
    const listener = AccessibilityInfo.addEventListener('reduceMotionChanged', update);
    return () => listener.remove();
  }, []);
  return useCallback(() => {
    if (reduced.current) return;
    const fade = { type: LayoutAnimation.Types.easeInEaseOut, property: LayoutAnimation.Properties.opacity };
    LayoutAnimation.configureNext({ duration: 190, create: fade, update: { type: fade.type }, delete: fade });
  }, []);
}

function Brand() {
  const c = useColors();
  return (
    <View style={[styles.row, { marginBottom: 22 }]}>
      <View style={{ width: 32, height: 31 }}>
        {[
          [0, 0],
          [16, 0],
          [8, 14],
        ].map(([left, top], i) => (
          <View key={i} style={{ position: 'absolute', left, top }}>
            <View style={[styles.triangle, { borderBottomColor: i === 1 ? '#ffc74a' : '#ffde7f' }]} />
            <View
              style={[
                styles.triangle,
                {
                  position: 'absolute',
                  top: 4,
                  transform: [{ rotate: '180deg' }],
                  borderBottomColor: i === 1 ? '#ffc74a' : '#ffde7f',
                },
              ]}
            />
            <View style={[styles.row, { gap: 0, marginTop: 2 }]}>
              <View
                style={[
                  styles.face,
                  { backgroundColor: ['#ffc43d', '#f5a91c', '#ffce54'][i], transform: [{ skewY: '30deg' }] },
                ]}
              />
              <View style={[styles.face, { backgroundColor: '#ce7114', transform: [{ skewY: '-30deg' }] }]} />
            </View>
          </View>
        ))}
      </View>
      <Text style={{ fontSize: 22, fontWeight: '700', letterSpacing: -0.8, color: c.ink }}>Hive</Text>
    </View>
  );
}

function Button({
  title,
  action,
  primary,
  disabled,
  label,
}: {
  title: string;
  action: () => void;
  primary?: boolean;
  disabled?: boolean;
  label?: string;
}) {
  const c = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label || title}
      disabled={disabled}
      onPress={action}
      style={({ pressed }) => [
        styles.button,
        primary && styles.primary,
        { opacity: disabled ? 0.45 : pressed ? 0.65 : 1 },
      ]}
    >
      <Text style={{ fontSize: 15, fontWeight: '600', color: primary ? '#211b0b' : c.gold }}>{title}</Text>
    </Pressable>
  );
}

function Picker({ connect, animate }: { connect: (item: Forward) => void; animate: () => void }) {
  const c = useColors();
  const [items, setItems] = useState<Forward[]>();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState(''),
    [port, setPort] = useState('');
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const field = useRef<ComponentRef<typeof TextInput>>(null);
  const lock = useRef(false);
  const next = makeForward(name, port);
  const duplicate = items?.some((item) => item.port === Number(port));
  const help = { color: c.muted };
  const input = [styles.input, { color: c.ink, borderColor: c.line, backgroundColor: c.panel }];

  const load = useCallback(async () => {
    setError('');
    try {
      const saved = readForwards(await SecureStore.getItemAsync(storageKey));
      animate();
      setItems(saved);
    } catch {
      animate();
      setError('Couldn’t read your shortcuts. Unlock this phone and try again.');
    }
  }, [animate]);
  useEffect(() => {
    void load();
  }, [load]);

  async function save(list: Forward[], open?: Forward) {
    if (lock.current) return;
    lock.current = true;
    Keyboard.dismiss();
    setBusy(true);
    setError('');
    try {
      await SecureStore.setItemAsync(storageKey, JSON.stringify(list), {
        keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      });
      animate();
      setItems(list);
      if (open) connect(open);
    } catch {
      animate();
      setError('Couldn’t save this change on your phone. Please try again.');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function add() {
    if (next && items && !duplicate && items.length < maxForwards) void save([...items, next], next);
  }
  function toggle() {
    animate();
    setName('');
    setPort('');
    setError('');
    setAdding(!adding);
  }
  function remove(item: Forward) {
    Alert.alert(
      'Remove ' + item.label + '?',
      'This removes only the shortcut. To erase the pairing key, forget this phone inside Hive first. Revoke access on the computer to block it there.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove shortcut',
          style: 'destructive',
          onPress: () => {
            if (items) void save(items.filter((other) => other.port !== item.port));
          },
        },
      ],
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
      <View style={styles.form}>
        <Brand />
        {!items ? (
          error ? (
            <Button title="Try again" primary action={load} />
          ) : (
            <ActivityIndicator color={c.gold} />
          )
        ) : adding || !items.length ? (
          <>
            <Text accessibilityRole="header" style={[styles.title, { color: c.ink }]}>
              Connect a computer
            </Text>
            <Text style={[styles.body, help]}>
              Forward Hive’s port through your private tunnel. Give each computer a different local port on
              this phone.
            </Text>
            <View style={styles.field}>
              <Text style={[styles.label, { color: c.ink }]}>Computer name</Text>
              <TextInput
                accessibilityLabel="Computer name"
                value={name}
                onChangeText={setName}
                maxLength={maxLabel}
                style={input}
                placeholder="Studio PC"
                placeholderTextColor={c.muted}
                autoCorrect={false}
                autoComplete="off"
                returnKeyType="next"
                onSubmitEditing={() => field.current?.focus()}
                editable={!busy}
              />
            </View>
            <View style={styles.field}>
              <Text style={[styles.label, { color: c.ink }]}>Local port</Text>
              <TextInput
                ref={field}
                accessibilityLabel="Local port"
                value={port}
                onChangeText={setPort}
                style={input}
                inputMode="numeric"
                placeholder="4317"
                placeholderTextColor={c.muted}
                autoComplete="off"
                returnKeyType="done"
                onSubmitEditing={add}
                editable={!busy}
              />
              {duplicate || (port && !validInput(port)) ? (
                <Text accessibilityRole="alert" style={{ color: c.danger }}>
                  {duplicate ? 'This port already has a shortcut.' : 'Enter a port from 1024 to 65535.'}
                </Text>
              ) : null}
            </View>
            <Button title="Save and connect" primary action={add} disabled={!next || duplicate || busy} />
            {!!items.length && <Button title="Back to computers" action={toggle} disabled={busy} />}
          </>
        ) : (
          <>
            <Text accessibilityRole="header" style={[styles.title, { color: c.ink }]}>
              Computers
            </Text>
            <Text style={[styles.body, help]}>Start your private tunnel, then choose a computer.</Text>
            <View>
              {items.map((item) => (
                <View key={item.port} style={[styles.row, styles.shortcut, { borderColor: c.line }]}>
                  <Pressable
                    disabled={busy}
                    accessibilityRole="button"
                    accessibilityLabel={'Connect to ' + item.label + ', port ' + item.port}
                    style={({ pressed }) => [
                      styles.flex,
                      styles.field,
                      { paddingVertical: 12, opacity: pressed ? 0.6 : 1 },
                    ]}
                    onPress={() => connect(item)}
                  >
                    <Text numberOfLines={1} style={[styles.name, { color: c.ink }]}>
                      {item.label}
                    </Text>
                    <Text style={help}>127.0.0.1:{item.port}</Text>
                  </Pressable>
                  <Button
                    title="Remove"
                    label={'Remove ' + item.label + ' shortcut'}
                    action={() => remove(item)}
                    disabled={busy}
                  />
                </View>
              ))}
            </View>
            {items.length < maxForwards ? (
              <Button title="Add a computer" primary disabled={busy} action={toggle} />
            ) : (
              <Text style={help}>Remove a shortcut to add another computer.</Text>
            )}
          </>
        )}
        {error && (
          <Text accessibilityRole="alert" style={{ color: c.danger }}>
            {error}
          </Text>
        )}
        <Text style={[styles.note, help]}>
          Pairing keys stay on this phone. Keep each port reserved for the same trusted computer.
        </Text>
      </View>
    </ScrollView>
  );
}

function confirmNotifications(item: Forward) {
  return new Promise<boolean>((resolve) =>
    Alert.alert(
      'Allow Hive notifications?',
      'Share this phone’s push token with ' +
        item.label +
        ' on port ' +
        item.port +
        '? Expo relays alerts through Apple or Google. Only continue if your trusted tunnel is connected.',
      [
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
        { text: 'Continue', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    ),
  );
}

async function getToken(id: string, active: () => boolean) {
  // Even loading the notifications module can initiate token synchronization.
  const notifications = await import('expo-notifications');
  if (!active()) return;
  if (Platform.OS === 'android') {
    await notifications.setNotificationChannelAsync('default', {
      name: 'Hive alerts',
      importance: notifications.AndroidImportance.DEFAULT,
      lockscreenVisibility: notifications.AndroidNotificationVisibility.PRIVATE,
    });
  }
  if (!active()) return;
  const permission = await notifications.requestPermissionsAsync({
    ios: { allowAlert: true, allowBadge: false, allowSound: true },
  });
  if (!permission.granted || !active()) return;
  const registration = notifications.getExpoPushTokenAsync({ projectId: id }).then(async (token) => {
    // Don't leave background token synchronization running after an opt-in.
    await notifications.setAutoServerRegistrationEnabledAsync(false);
    if (token.type === 'expo' && /^(?:Expo|Exponent)PushToken\[[A-Za-z0-9_-]{8,200}\]$/.test(token.data))
      return token.data;
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), 25000);
  });
  try {
    return await Promise.race([registration, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function Phone({
  item,
  disconnect,
  retry,
  animate,
}: {
  item: Forward;
  disconnect: () => void;
  retry: () => void;
  animate: () => void;
}) {
  const c = useColors();
  const url = phoneUrl(item.port);
  const view = useRef<WebView<object>>(null);
  const page = useRef<{ key: string; url: string } | null>(null);
  const challenge = useRef<{ proof: string; request: string } | null>(null);
  const busy = useRef(false);
  const stopped = useRef(false);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  function clearPage() {
    page.current = null;
    challenge.current = null;
    busy.current = false;
  }
  function stop() {
    stopped.current = true;
    clearPage();
    view.current?.stopLoading();
  }
  function fail() {
    if (stopped.current) return;
    stop();
    animate();
    setStatus('failed');
  }
  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      stop();
      disconnect();
      return true;
    });
    const state = AppState.addEventListener('change', (next) => {
      if (next === 'background') {
        view.current?.injectJavaScript("window.dispatchEvent(new Event('hive-backgrounding'));true;");
      }
    });
    return () => {
      clearPage();
      back.remove();
      state.remove();
    };
  }, [disconnect]);

  function loaded(at: string) {
    if (stopped.current) return;
    if (!isPhonePage(item.port, at)) return fail();
    clearPage();
    const key = uuid.v4();
    page.current = { key, url: at };
    animate();
    setStatus('ready');
    if (projectId)
      view.current?.injectJavaScript(`
      if (window === top && location.href === ${JSON.stringify(url)} && window.isSecureContext && window.crypto?.subtle) {
        window.HivePhoneDocument = ${JSON.stringify(key)};
        window.HivePhonePush = true;
        window.dispatchEvent(new Event('hive-phone-push-ready'));
      }
      true;`);
  }

  async function message(at: string, data: string) {
    const current = page.current;
    if (!projectId || !current || busy.current || AppState.currentState !== 'active') return;
    // WebView 14 on Android sends just sourceOrigin. Verify both the last
    // full navigation and the live main frame, including its pending request.
    const candidate = pushRequest(item.port, at, data, Platform.OS === 'android' ? current.url : undefined);
    if (!candidate) return;
    const verified = challenge.current?.proof === candidate ? challenge.current : null;
    const request = verified?.request ?? candidate;
    const send = (script: string) =>
      view.current?.injectJavaScript(`
      if (window === top && location.href === ${JSON.stringify(url)} &&
          window.HivePhoneDocument === ${JSON.stringify(current.key)} &&
          window.HivePhonePushRequest === ${JSON.stringify(request)}) {
        ${script}
      }
      true;`);
    if (!verified) {
      const proof = uuid.v4();
      challenge.current = { proof, request };
      send(
        `window.ReactNativeWebView.postMessage(${JSON.stringify(JSON.stringify({ kind: 'hive-phone-push', request: proof }))});`,
      );
      return;
    }
    challenge.current = null;
    busy.current = true;
    const active = () => page.current === current && !!view.current;
    let token: string | undefined;
    try {
      if ((await confirmNotifications(item)) && active()) token = await getToken(projectId, active);
    } catch {
      // Native errors can contain provider details. Never reflect or log them.
    }
    if (!active()) return;
    busy.current = false;
    const detail = token ? { request, token } : { request, error: 'Notifications were not enabled.' };
    send(`window.dispatchEvent(new CustomEvent('hive-phone-push', {detail:${JSON.stringify(detail)}}));`);
  }

  return (
    <View style={styles.flex}>
      <View style={[styles.row, styles.toolbar, { borderColor: c.line }]}>
        <Button
          title="Disconnect"
          action={() => {
            stop();
            disconnect();
          }}
        />
        <View style={styles.flex}>
          <Text style={[styles.label, { color: c.ink, textAlign: 'center' }]} numberOfLines={1}>
            {item.label}
          </Text>
          <Text style={{ color: c.muted, textAlign: 'center', fontSize: 12 }}>Port {item.port}</Text>
        </View>
        {status !== 'ready' && (
          <Button
            title="Retry"
            action={() => {
              stop();
              retry();
            }}
          />
        )}
      </View>
      {status === 'failed' ? (
        <View style={styles.center}>
          <Text accessibilityRole="alert" style={[styles.title, { color: c.ink }]}>
            Couldn’t reach Hive
          </Text>
          <Text style={[styles.body, { color: c.muted, textAlign: 'center' }]}>
            Check that Hive is open and your private tunnel connects local port {item.port} to Hive on the
            computer.
          </Text>
        </View>
      ) : (
        <View style={styles.flex}>
          <WebView<object>
            ref={view}
            style={{ backgroundColor: c.paper }}
            source={{ uri: url }}
            javaScriptEnabled
            domStorageEnabled
            incognito={false}
            sharedCookiesEnabled={false}
            thirdPartyCookiesEnabled={false}
            webviewDebuggingEnabled={false}
            allowFileAccess={false}
            allowFileAccessFromFileURLs={false}
            allowUniversalAccessFromFileURLs={false}
            mixedContentMode="never"
            dataDetectorTypes="none"
            geolocationEnabled={false}
            mediaCapturePermissionGrantType="prompt"
            mediaPlaybackRequiresUserAction
            // Android reuses an existing OS permission. Restrict Hive dictation to
            // an active user gesture in the visible phone document on each use.
            injectedJavaScript={
              Platform.OS === 'android'
                ? `
          (() => {
            const devices = navigator.mediaDevices;
            if (!devices?.getUserMedia) return;
            const capture = devices.getUserMedia.bind(devices);
            devices.getUserMedia = (constraints) => {
              if (window !== top || location.href !== ${JSON.stringify(url)} || document.hidden ||
                  !navigator.userActivation?.isActive || !constraints?.audio || constraints.video) {
                return Promise.reject(new DOMException('Microphone unavailable', 'NotAllowedError'));
              }
              return capture(constraints);
            };
          })();
          true;`
                : undefined
            }
            allowsLinkPreview={false}
            allowsBackForwardNavigationGestures={false}
            javaScriptCanOpenWindowsAutomatically={false}
            setSupportMultipleWindows
            onOpenWindow={() => {}}
            onFileDownload={fail}
            onError={fail}
            onRenderProcessGone={fail}
            onContentProcessDidTerminate={fail}
            onHttpError={({ nativeEvent }) => {
              if (nativeEvent.url === url) fail();
            }}
            // A whitelist miss makes this library open the URL in a different app.
            // Route every scheme through our own exact check instead.
            originWhitelist={['*']}
            onShouldStartLoadWithRequest={(nav) =>
              !stopped.current && nav.isTopFrame !== false && isPhonePage(item.port, nav.url)
            }
            onNavigationStateChange={(nav) => {
              if (!isPhonePage(item.port, nav.url)) fail();
            }}
            onLoadStart={({ nativeEvent }) => {
              clearPage();
              if (!isPhonePage(item.port, nativeEvent.url)) return fail();
              if (!stopped.current) {
                animate();
                setStatus('loading');
              }
            }}
            onLoad={({ nativeEvent }) => loaded(nativeEvent.url)}
            onMessage={
              projectId ? ({ nativeEvent }) => void message(nativeEvent.url, nativeEvent.data) : undefined
            }
          />
          {status === 'loading' && (
            <View style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: c.paper }]}>
              <ActivityIndicator color={c.gold} />
              <Text style={{ color: c.muted }}>Connecting to Hive…</Text>
            </View>
          )}
        </View>
      )}
    </View>
  );
}

function Shell() {
  const c = useColors();
  const [item, select] = useState<Forward>();
  const [attempt, retry] = useState(0);
  const animate = useTransition();
  const disconnect = useCallback(() => {
    animate();
    select(undefined);
  }, [animate]);
  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: c.paper }]}>
      <StatusBar barStyle={useColorScheme() === 'light' ? 'dark-content' : 'light-content'} />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {item ? (
          <Phone
            key={item.port + '-' + attempt}
            item={item}
            animate={animate}
            disconnect={disconnect}
            retry={() => {
              animate();
              retry((n) => n + 1);
            }}
          />
        ) : (
          <Picker
            animate={animate}
            connect={(next) => {
              animate();
              select(next);
            }}
          />
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <Shell />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  triangle: {
    width: 0,
    height: 0,
    borderLeftWidth: 7,
    borderRightWidth: 7,
    borderBottomWidth: 4,
    borderColor: 'transparent',
  },
  face: { width: 7, height: 9 },
  scroll: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 22, paddingVertical: 32 },
  form: { width: '100%', maxWidth: 400, alignSelf: 'center', gap: 18 },
  field: { gap: 7 },
  title: { fontSize: 26, fontWeight: '700', letterSpacing: -0.9 },
  label: { fontSize: 14, fontWeight: '600' },
  name: { fontSize: 16, fontWeight: '600' },
  body: { fontSize: 15, lineHeight: 23 },
  note: { fontSize: 13, lineHeight: 20, marginTop: 10 },
  input: { borderRadius: 13, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 13, fontSize: 16 },
  button: {
    minHeight: 44,
    minWidth: 48,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 8,
    borderRadius: 13,
  },
  primary: { minHeight: 50, backgroundColor: '#ffcb59' },
  shortcut: { borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: 4 },
  toolbar: { paddingHorizontal: 8, minHeight: 52, borderBottomWidth: StyleSheet.hairlineWidth },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 14 },
});

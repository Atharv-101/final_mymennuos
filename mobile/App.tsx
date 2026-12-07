import React, { useEffect, useState } from 'react';
import {
  BackHandler,
  FlatList,
  SafeAreaView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { io } from 'socket.io-client';

// Point to the restaurant's local Wi-Fi MyMenuOS server IP (works 100% offline without internet)
const DEFAULT_SERVER_URL = 'http://192.168.1.100:3000';

interface StaffSession {
  token: string;
  user: { id: string; name: string; role: string; branch_id: string | null; restaurant_name?: string };
}

interface FloorTable {
  id: string;
  code: string;
  name: string;
  status: string;
  running_subtotal: number;
  item_count: number;
}

interface KotItem {
  id: string;
  kot_number: string;
  table_name: string | null;
  department: string;
  status: string;
  items: { id: string; item_name: string; quantity: number }[];
}

export default function App() {
  const [serverUrl, setServerUrl] = useState(DEFAULT_SERVER_URL);
  const [email, setEmail] = useState('captain@spiceroute.in');
  const [password, setPassword] = useState('Demo@123');
  const [session, setSession] = useState<StaffSession | null>(null);
  const [tables, setTables] = useState<FloorTable[]>([]);
  const [kots, setKots] = useState<KotItem[]>([]);
  const [error, setError] = useState('');

  const login = async () => {
    setError('');
    try {
      const resp = await fetch(`${serverUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const json = await resp.json();
      if (!resp.ok) throw new Error(json.error || 'Login failed');
      setSession(json);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to reach local server');
    }
  };

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (session) {
        setSession(null);
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [session]);

  useEffect(() => {
    if (!session) return;
    const branchId = session.user.branch_id || 'br_pune_kp';
    const headers = { Authorization: `Bearer ${session.token}` };

    const sync = async () => {
      if (session.user.role === 'kitchen') {
        const res = await fetch(`${serverUrl}/api/kots?branchId=${branchId}`, { headers });
        const json = await res.json();
        setKots(json.kots || []);
      } else {
        const res = await fetch(`${serverUrl}/api/tables?branchId=${branchId}`, { headers });
        const json = await res.json();
        setTables(json.tables || []);
      }
    };

    sync();
    const socket = io(serverUrl, { path: '/socket.io' });
    socket.emit('join:branch', branchId);
    socket.on('tables:updated', sync);
    socket.on('kds:updated', sync);
    socket.on('kds:new-kot', sync);
    return () => {
      socket.disconnect();
    };
  }, [session, serverUrl]);

  if (!session) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.card}>
          <Text style={styles.brand}>MyMenuOS Mobile</Text>
          <Text style={styles.subtitle}>ATH Innovations · Android & iOS Native Terminal</Text>
          <TextInput style={styles.input} value={serverUrl} onChangeText={setServerUrl} placeholder="Local Server URL" />
          <TextInput style={styles.input} value={email} onChangeText={setEmail} placeholder="Staff Email" autoCapitalize="none" />
          <TextInput style={styles.input} value={password} onChangeText={setPassword} placeholder="Password" secureTextEntry />
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <TouchableOpacity style={styles.button} onPress={login}>
            <Text style={styles.buttonText}>Sign In</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <View>
          <Text style={styles.brand}>{session.user.name}</Text>
          <Text style={styles.subtitle}>{session.user.role.toUpperCase()} · {session.user.restaurant_name}</Text>
        </View>
        <TouchableOpacity onPress={() => setSession(null)}>
          <Text style={styles.signOut}>Sign Out</Text>
        </TouchableOpacity>
      </View>

      {session.user.role === 'kitchen' ? (
        <FlatList
          data={kots}
          keyExtractor={(item) => item.id}
          contentContainerStyle={{ padding: 16 }}
          renderItem={({ item }) => (
            <View style={styles.rowCard}>
              <Text style={styles.rowTitle}>{item.kot_number} · {item.table_name || 'Takeaway'}</Text>
              <Text style={styles.subtitle}>{item.department} · {item.status.toUpperCase()}</Text>
              {item.items.map((it) => (
                <Text key={it.id} style={styles.itemLine}>{it.quantity}× {it.item_name}</Text>
              ))}
            </View>
          )}
        />
      ) : (
        <FlatList
          data={tables}
          numColumns={2}
          keyExtractor={(item) => item.id}
          contentContainerStyle={{ padding: 12 }}
          renderItem={({ item }) => (
            <View style={styles.tableCard}>
              <Text style={styles.rowTitle}>{item.code}</Text>
              <Text style={styles.subtitle}>{item.status.toUpperCase()}</Text>
              <Text style={styles.amount}>₹{item.running_subtotal}</Text>
            </View>
          )}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  card: { margin: 20, padding: 20, backgroundColor: '#FFFFFF', borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0' },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 16, backgroundColor: '#FFFFFF', borderBottomWidth: 1, borderColor: '#E2E8F0' },
  brand: { fontSize: 18, fontWeight: '700', color: '#0F172A' },
  subtitle: { fontSize: 12, color: '#64748B', marginTop: 2 },
  input: { marginTop: 12, borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14 },
  button: { marginTop: 16, backgroundColor: '#0F172A', paddingVertical: 14, borderRadius: 10, alignItems: 'center' },
  buttonText: { color: '#FFFFFF', fontWeight: '600', fontSize: 14 },
  error: { color: '#DC2626', fontSize: 12, marginTop: 8 },
  signOut: { color: '#DC2626', fontSize: 12, fontWeight: '600' },
  rowCard: { backgroundColor: '#FFFFFF', padding: 14, borderRadius: 12, marginBottom: 10, borderWidth: 1, borderColor: '#E2E8F0' },
  tableCard: { flex: 1, margin: 6, backgroundColor: '#FFFFFF', padding: 14, borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0' },
  rowTitle: { fontSize: 15, fontWeight: '700', color: '#0F172A' },
  itemLine: { fontSize: 13, color: '#334155', marginTop: 4 },
  amount: { fontSize: 16, fontWeight: '700', color: '#059669', marginTop: 8 },
});

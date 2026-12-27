import 'dart:convert';
import 'dart:io';
import 'package:http/http.dart' as http;

class NetworkService {
  // Read strictly from environment variable RAPIDAPI_KEY
  String get _aeroKey => (Platform.environment['RAPIDAPI_KEY'] ?? '').trim();

  static const _departuresTtl = Duration(minutes: 15);
  static const _networkTtl = Duration(seconds: 30);

  final Map<String, ({List<dynamic> departures, DateTime fetchedAt})>
      _departuresCache = {};

  Map<String, dynamic>? _vatsimCache;
  DateTime? _vatsimFetchedAt;

  Map<String, dynamic>? _ivaoCache;
  DateTime? _ivaoFetchedAt;

  // 1. AeroDataBox Live Airport Departures (RapidAPI)
  Future<List<dynamic>> getAirportDepartures(String icao) async {
    final code = icao.trim().toUpperCase();
    final cached = _departuresCache[code];
    if (cached != null &&
        DateTime.now().difference(cached.fetchedAt) < _departuresTtl) {
      return cached.departures;
    }

    if (_aeroKey.isEmpty) {
      print(
          'AeroDataBox warning: RAPIDAPI_KEY environment variable is not set.');
      return [];
    }

    try {
      final uri = Uri.https(
        'aerodatabox.p.rapidapi.com',
        '/flights/airports/icao/$code',
        {
          'offsetMinutes': '-60',
          'durationMinutes': '720',
          'withLeg': 'true',
          'direction': 'Departure',
          'withCancelled': 'false',
          'withCodeshared': 'false',
          'withCargo': 'true',
          'withPrivate': 'false',
        },
      );

      final res = await http.get(uri, headers: {
        'x-rapidapi-key': _aeroKey,
        'x-rapidapi-host': 'aerodatabox.p.rapidapi.com',
      }).timeout(const Duration(seconds: 10));

      if (res.statusCode == 200) {
        final data = jsonDecode(res.body) as Map<String, dynamic>;
        final departures = (data['departures'] as List?) ?? [];
        _departuresCache[code] = (
          departures: departures,
          fetchedAt: DateTime.now(),
        );
        print('AeroDataBox: cached ${departures.length} live departures from $code');
        return departures;
      } else {
        print('AeroDataBox HTTP ${res.statusCode} for $code');
      }
    } catch (e) {
      print('AeroDataBox error for $code: $e');
    }

    return [];
  }

  // 2. VATSIM v3 Live Feed
  Future<Map<String, dynamic>> getVatsimSummary() async {
    if (_vatsimCache != null &&
        _vatsimFetchedAt != null &&
        DateTime.now().difference(_vatsimFetchedAt!) < _networkTtl) {
      return _vatsimCache!;
    }

    try {
      final uri = Uri.parse('https://data.vatsim.net/v3/vatsim-data.json');
      final res = await http.get(uri).timeout(const Duration(seconds: 10));

      if (res.statusCode == 200) {
        final data = jsonDecode(res.body) as Map<String, dynamic>;
        final rawPilots = (data['pilots'] as List?) ?? [];
        final rawControllers = (data['controllers'] as List?) ?? [];

        final pilots = rawPilots.map((p) {
          final fp = p['flight_plan'] as Map<String, dynamic>?;
          return {
            'callsign': p['callsign'] ?? '',
            'aircraft': fp?['aircraft_short'] ?? 'N/A',
            'dep': fp?['departure'] ?? '',
            'arr': fp?['arrival'] ?? '',
            'lat': p['latitude'],
            'lon': p['longitude'],
            'alt': p['altitude'] ?? 0,
            'hdg': p['heading'] ?? 0,
            'gs': p['groundspeed'] ?? 0,
          };
        }).toList();

        final controllers = rawControllers
            .where((c) => (c['facility'] as int? ?? 0) > 0)
            .map((c) => {
                  'callsign': c['callsign'] ?? '',
                  'frequency': c['frequency'] ?? '',
                  'facility': c['facility'] ?? 0,
                })
            .toList();

        _vatsimCache = {
          'total_pilots': rawPilots.length,
          'total_controllers': controllers.length,
          'pilots': pilots,
          'controllers': controllers,
          'updated_at': DateTime.now().toUtc().toIso8601String(),
        };
        _vatsimFetchedAt = DateTime.now();
        return _vatsimCache!;
      }
    } catch (e) {
      print('VATSIM feed fetch error: $e');
    }

    return _vatsimCache ?? _emptyFeed();
  }

  // 3. IVAO Whazzup v2 Live Feed
  Future<Map<String, dynamic>> getIvaoSummary() async {
    if (_ivaoCache != null &&
        _ivaoFetchedAt != null &&
        DateTime.now().difference(_ivaoFetchedAt!) < _networkTtl) {
      return _ivaoCache!;
    }

    try {
      final uri = Uri.parse('https://api.ivao.aero/v2/tracker/whazzup');
      final res = await http.get(uri).timeout(const Duration(seconds: 10));

      if (res.statusCode == 200) {
        final data = jsonDecode(res.body) as Map<String, dynamic>;
        final clients = (data['clients'] as Map<String, dynamic>?) ?? {};
        final rawPilots = (clients['pilots'] as List?) ?? [];
        final rawControllers = (clients['atcs'] as List?) ?? [];

        final pilots = rawPilots.map((p) {
          final fp = p['flightPlan'] as Map<String, dynamic>?;
          final track = p['lastTrack'] as Map<String, dynamic>?;
          final ac = fp?['aircraft'] as Map<String, dynamic>?;
          return {
            'callsign': p['callsign'] ?? '',
            'aircraft': ac?['icaoCode'] ?? fp?['aircraftId'] ?? 'N/A',
            'dep': fp?['departureId'] ?? '',
            'arr': fp?['arrivalId'] ?? '',
            'lat': track?['latitude'],
            'lon': track?['longitude'],
            'alt': track?['altitude'] ?? 0,
            'hdg': track?['heading'] ?? 0,
            'gs': track?['groundSpeed'] ?? 0,
          };
        }).toList();

        final controllers = rawControllers.map((c) {
          final cs = (c['callsign'] ?? '').toString().toUpperCase();
          final session = c['atcSession'] as Map<String, dynamic>?;
          return {
            'callsign': cs,
            'frequency': session?['frequency']?.toString() ?? '',
            'facility': _ivaoFacilityCode(cs),
          };
        }).toList();

        _ivaoCache = {
          'total_pilots': rawPilots.length,
          'total_controllers': controllers.length,
          'pilots': pilots,
          'controllers': controllers,
          'updated_at': DateTime.now().toUtc().toIso8601String(),
        };
        _ivaoFetchedAt = DateTime.now();
        return _ivaoCache!;
      }
    } catch (e) {
      print('IVAO feed fetch error: $e');
    }

    return _ivaoCache ?? _emptyFeed();
  }

  // Maps IVAO callsign suffix to VATSIM-style facility level so FIR polygons work
  int _ivaoFacilityCode(String callsign) {
    if (callsign.endsWith('_CTR') || callsign.endsWith('_FSS')) return 6;
    if (callsign.endsWith('_APP') || callsign.endsWith('_DEP')) return 5;
    if (callsign.endsWith('_TWR')) return 4;
    if (callsign.endsWith('_GND')) return 3;
    if (callsign.endsWith('_DEL')) return 2;
    return 1;
  }

  Map<String, dynamic> _emptyFeed() => {
        'total_pilots': 0,
        'total_controllers': 0,
        'pilots': [],
        'controllers': [],
      };
}
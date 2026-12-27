import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:http/http.dart' as http;
import 'package:directto/services/network_service.dart';

class FlightRepository {
  final NetworkService _networkService;
  final _random = Random();

  final Map<String, String> _countryNames = {};
  Map<String, dynamic> _airports = {};
  final Map<String, Map<String, dynamic>> _airportsByIata = {};
  List<Map<String, dynamic>> _airportList = [];
  final List<Map<String, dynamic>> _aircraftCatalog = [];

  final Map<String, Map<String, String>> _airlines = {};
  final List<Map<String, dynamic>> _fallbackRoutes = [];
  bool _fallbackLoaded = false;

  static const _hubsByRegion = {
    'Middle East': ['LLBG', 'OMDB', 'OTHH', 'OEJN', 'OJAI'],
    'Europe': ['EGLL', 'EDDF', 'LFPG', 'EHAM', 'LSZH', 'LEMD', 'LIRF', 'LFMN'],
    'North America': ['KJFK', 'KLAX', 'KORD', 'KATL', 'CYYZ', 'KSFO'],
    'South America': ['SBGR', 'SCEL', 'SKBO', 'SAEZ'],
    'Asia': ['RJTT', 'VHHH', 'WSSS', 'RKSI', 'VTBS'],
    'Africa': ['FAOR', 'HECA', 'GMMN', 'HAAB'],
    'Oceania': ['YSSY', 'YMML', 'NZAA'],
  };

  static const _allHubs = [
    'LLBG',
    'EGLL',
    'EDDF',
    'LFPG',
    'EHAM',
    'OMDB',
    'OTHH',
    'KJFK',
    'KLAX',
    'KORD',
    'RJTT',
    'VHHH',
    'WSSS',
    'LSZH',
    'LEMD',
    'LIRF',
    'YSSY',
    'SBGR',
    'FAOR',
  ];

  static const _telephonyOverrides = {
    'VOZ': 'VELOCITY', // Virgin Australia (old OpenFlights data says VIRGIN)
    'AAL': 'AMERICAN',
    'BAW': 'SPEEDBIRD',
    'DLH': 'LUFTHANSA',
    'AFR': 'AIRFRANS',
    'ELY': 'EL AL',
    'EZY': 'EASY',
    'RYR': 'RYANAIR',
    'UAE': 'EMIRATES',
    'QTR': 'QATARI',
  };

  FlightRepository(this._networkService);

  // ---------------------------------------------------------------------------
  // 1. COUNTRIES (Local data/countries.csv)
  // ---------------------------------------------------------------------------
  Future<void> _ensureCountriesLoaded() async {
    if (_countryNames.isNotEmpty) return;
    final file = File('data/countries.csv');
    if (!file.existsSync()) return;

    try {
      final lines = await file.readAsLines();
      for (var i = 1; i < lines.length; i++) {
        final line = lines[i].trim();
        if (line.isEmpty) continue;
        final cols = _parseCsvLine(line);
        if (cols.length < 2) continue;
        final code = cols[0].trim().toUpperCase();
        final name = cols.length >= 4 ? cols[3].trim() : cols[1].trim();
        if (code.isNotEmpty && name.isNotEmpty) {
          _countryNames[code] = name;
        }
      }
      print('Loaded ${_countryNames.length} countries from data/countries.csv');
    } catch (e) {
      print('Countries CSV load error: $e');
    }
  }

  Future<List<Map<String, dynamic>>> getCountries() async {
    await _ensureCountriesLoaded();

    final file = File('data/countries.csv');
    final countryRecords = <Map<String, dynamic>>[];
    if (file.existsSync()) {
      try {
        final lines = await file.readAsLines();
        for (var i = 1; i < lines.length; i++) {
          final cols = _parseCsvLine(lines[i]);
          if (cols.length < 4) continue;
          final code = cols[0].trim().toUpperCase();
          final lat = double.tryParse(cols[1].trim());
          final lon = double.tryParse(cols[2].trim());
          final name = cols[3].trim();
          if (code.isEmpty || name.isEmpty) continue;
          countryRecords.add({
            'code': code,
            'name': name,
            'lat': lat,
            'lon': lon,
          });
        }
      } catch (e) {
        print('Countries CSV load error: $e');
      }
    }

    countryRecords.sort(
      (a, b) => a['name'].toString().compareTo(b['name'].toString()),
    );
    return countryRecords;
  }

  // ---------------------------------------------------------------------------
  // 2. AIRPORTS (Local data/world-airports.csv, fallback to mwgg/Airports)
  // ---------------------------------------------------------------------------
  Future<void> _ensureAirportsLoaded() async {
    if (_airports.isNotEmpty) return;
    await _ensureCountriesLoaded();

    final file = File('data/world-airports.csv');
    if (file.existsSync()) {
      try {
        final lines = await file.readAsLines();
        if (lines.isNotEmpty) {
          final headers = _parseCsvLine(lines.first)
              .map((h) => h.toLowerCase().trim())
              .toList();

          int idx(String name) => headers.indexOf(name);
          final iIdent = idx('ident');
          final iIcao = idx('icao_code');
          final iIata = idx('iata_code');
          final iName = idx('name');
          final iCity = idx('municipality');
          final iCountry = idx('iso_country');
          final iContinent = idx('continent');
          final iLat = idx('latitude_deg');
          final iLon = idx('longitude_deg');
          final iElev = idx('elevation_ft');
          final iType = idx('type');

          final parsedList = <Map<String, dynamic>>[];

          for (var i = 1; i < lines.length; i++) {
            final line = lines[i].trim();
            if (line.isEmpty) continue;
            final cols = _parseCsvLine(line);

            String getCol(int index) =>
                (index >= 0 && index < cols.length) ? cols[index].trim() : '';

            final type = getCol(iType);
            if (type != 'large_airport' && type != 'medium_airport') continue;

            var icao = getCol(iIcao).toUpperCase();
            if (icao.length != 4) icao = getCol(iIdent).toUpperCase();
            if (icao.length != 4) continue;

            final lat = double.tryParse(getCol(iLat));
            final lon = double.tryParse(getCol(iLon));
            if (lat == null || lon == null) continue;

            final iata = getCol(iIata).toUpperCase();
            final name = getCol(iName);
            final city = getCol(iCity).isNotEmpty ? getCol(iCity) : icao;
            final countryCode = getCol(iCountry).toUpperCase();
            final continent = getCol(iContinent).toUpperCase();
            final elev = int.tryParse(getCol(iElev)) ?? 0;
            final region = _regionFromCountry(countryCode, continent);
            final countryName = _countryNames[countryCode] ?? countryCode;

            final aptMap = <String, dynamic>{
              'icao': icao,
              'iata': iata,
              'name': name.isNotEmpty ? name : icao,
              'city': city,
              'country': countryCode,
              'country_name': countryName,
              'region': region,
              'lat': lat,
              'lon': lon,
              'elevation': elev,
            };

            _airports[icao] = aptMap;
            if (iata.length == 3) {
              _airportsByIata[iata] = aptMap;
            }
            parsedList.add({
              'icao': icao,
              'city': city,
              'name': aptMap['name'],
              'country_name': countryName,
              'region': region,
            });
          }

          parsedList.sort(
            (a, b) => a['icao'].toString().compareTo(b['icao'].toString()),
          );
          _airportList = parsedList;
          print(
            'Loaded ${_airports.length} airports from data/world-airports.csv',
          );
          return;
        }
      } catch (e) {
        print('Local airports CSV load error: $e');
      }
    }

    // Remote fallback if local CSV is missing
    try {
      final res = await http
          .get(
            Uri.parse(
              'https://raw.githubusercontent.com/mwgg/Airports/master/airports.json',
            ),
          )
          .timeout(const Duration(seconds: 12));
      if (res.statusCode == 200) {
        _airports = jsonDecode(res.body) as Map<String, dynamic>;
        final parsedList = <Map<String, dynamic>>[];

        for (final entry in _airports.entries) {
          final icao = entry.key.toUpperCase();
          final apt = entry.value as Map<String, dynamic>;
          final iata = (apt['iata'] ?? '').toString().toUpperCase();
          final country = (apt['country'] ?? '').toString().toUpperCase();
          final region = _regionFromCountry(country, '');
          final city = (apt['city'] ?? icao).toString();
          final name = (apt['name'] ?? icao).toString();

          if (iata.length == 3) {
            _airportsByIata[iata] = {...apt, 'icao': icao};
          }
          parsedList.add({
            'icao': icao,
            'city': city,
            'name': name,
            'country_name': _countryNames[country] ?? country,
            'region': region,
          });
        }

        parsedList.sort(
          (a, b) => a['icao'].toString().compareTo(b['icao'].toString()),
        );
        _airportList = parsedList;
        print('Loaded ${_airports.length} airports from mwgg/Airports');
      }
    } catch (e) {
      print('Airports fetch error: $e');
    }
  }

  Future<List<Map<String, dynamic>>> getAirports() async {
    await _ensureAirportsLoaded();
    return _airportList;
  }

  // ---------------------------------------------------------------------------
  // 2B. AIRLINES CATALOG (Local data/airlines.dat)
  // ---------------------------------------------------------------------------
  Future<List<Map<String, dynamic>>> getAirlines() async {
    await _ensureFallbackRoutesLoaded();
    final seen = <String>{};
    final list = <Map<String, dynamic>>[];

    for (final rec in _airlines.values) {
      final icao = (rec['icao'] ?? '').toUpperCase();
      if (icao.length != 3 || !seen.add(icao)) continue;
      list.add({
        'icao': icao,
        'name': rec['name'] ?? icao,
        'callsign': rec['callsign'] ?? '',
      });
    }

    list.sort((a, b) => a['name'].toString().compareTo(b['name'].toString()));
    return list;
  }

  // ---------------------------------------------------------------------------
  // 3. AIRCRAFT CATALOG (Local data/aircraft.csv)
  // ---------------------------------------------------------------------------
  Future<List<Map<String, dynamic>>> getAircraftCatalog() async {
    if (_aircraftCatalog.isNotEmpty) return _aircraftCatalog;

    final file = File('data/aircraft.csv');
    if (file.existsSync()) {
      try {
        final lines = await file.readAsLines();
        final seen = <String>{};
        final list = <Map<String, dynamic>>[];

        for (var i = 1; i < lines.length; i++) {
          final line = lines[i].trim();
          if (line.isEmpty) continue;
          final cols = _parseCsvLine(line);
          if (cols.length < 2) continue;

          final icao = cols[0].trim().toUpperCase();
          final name = cols[1].trim();
          if (icao.length < 3 || icao.length > 4 || !seen.add(icao)) continue;

          final upperName = name.toUpperCase();
          final tags = <String>[];
          if (upperName.contains('AIRBUS')) tags.add('AIRBUS');
          if (upperName.contains('BOEING') ||
              upperName.contains('MCDONNELL') ||
              upperName.contains('DOUGLAS')) {
            tags.add('BOEING');
          }

          final category = _categoryForAircraft(icao, 1500);
          if (category == 'Regional Jets') tags.add('REGIONAL');
          if (category == 'Freighter' ||
              upperName.contains('FREIGHTER') ||
              upperName.contains('CARGO')) {
            tags.add('FREIGHTER');
          }
          if (upperName.contains('ATR') ||
              upperName.contains('DASH') ||
              upperName.contains('SAAB') ||
              upperName.contains('TURBOPROP') ||
              upperName.contains('FOKKER 50')) {
            tags.add('TURBOPROP');
            if (!tags.contains('REGIONAL')) tags.add('REGIONAL');
          }

          var group = 'NARROW-BODY & SINGLE-AISLE';
          if (tags.contains('FREIGHTER')) {
            group = 'HEAVY FREIGHTERS';
          } else if (tags.contains('TURBOPROP')) {
            group = 'TURBOPROPS';
          } else if (category == 'Regional Jets' || tags.contains('REGIONAL')) {
            group = 'REGIONAL JETS & COMMUTERS';
          } else if (category == 'Wide-body' || category == 'Jumbo') {
            group = 'WIDE-BODY & LONG-HAUL';
          }

          list.add({
            'icao': icao,
            'name': name,
            'desc': name,
            'group': group,
            'tags': tags,
          });
        }

        list.sort(
          (a, b) => a['icao'].toString().compareTo(b['icao'].toString()),
        );
        _aircraftCatalog.addAll(list);
        print(
          'Loaded ${_aircraftCatalog.length} aircraft types from data/aircraft.csv',
        );
      } catch (e) {
        print('Aircraft CSV load error: $e');
      }
    }

    return _aircraftCatalog;
  }

  // ---------------------------------------------------------------------------
  // 4. AIRLINES & FALLBACK ROUTES (data/airlines.dat + data/routes.dat)
  // ---------------------------------------------------------------------------
  Future<void> _ensureFallbackRoutesLoaded() async {
    if (_fallbackLoaded) return;
    await _ensureAirportsLoaded();

    try {
      // Load airlines.dat for official ATC telephony lookup
      String? airlinesText;
      final localAirlines = File('data/airlines.dat');
      if (localAirlines.existsSync()) {
        airlinesText = await localAirlines.readAsString();
      } else {
        final res = await http
            .get(
              Uri.parse(
                'https://raw.githubusercontent.com/jpatokal/openflights/master/data/airlines.dat',
              ),
            )
            .timeout(const Duration(seconds: 12));
        if (res.statusCode == 200) airlinesText = res.body;
      }

      if (airlinesText != null) {
        for (final line in airlinesText.split('\n')) {
          final cols = _parseCsvLine(line);
          if (cols.length < 8 || cols[7] != 'Y') continue;

          final name = cols[1].trim();
          final iata = cols[3].trim().toUpperCase();
          final icao = cols[4].trim().toUpperCase();
          final rawCallsign = cols[5].trim();
          final telephony =
              _telephonyOverrides[icao] ??
              ((rawCallsign.isNotEmpty && rawCallsign != r'\N')
                  ? rawCallsign.toUpperCase()
                  : name.toUpperCase());

          if (icao.length == 3 && icao != r'\N') {
            final record = {'icao': icao, 'name': name, 'callsign': telephony};
            _airlines[icao] = record;
            if (iata.length == 2 && iata != r'\N') {
              _airlines[iata] = record;
            }
          }
        }
        print('Loaded ${_airlines.length} airline callsign mappings');
      }

      // Load routes.dat for fallback schedule generation
      String? routesText;
      final localRoutes = File('data/routes.dat');
      if (localRoutes.existsSync()) {
        routesText = await localRoutes.readAsString();
      } else {
        final res = await http
            .get(
              Uri.parse(
                'https://raw.githubusercontent.com/jpatokal/openflights/master/data/routes.dat',
              ),
            )
            .timeout(const Duration(seconds: 15));
        if (res.statusCode == 200) routesText = res.body;
      }

      if (routesText != null && _airports.isNotEmpty) {
        final seen = <String>{};
        for (final line in routesText.split('\n')) {
          final cols = _parseCsvLine(line);
          if (cols.length < 9) continue;
          if (cols[7].trim() != '0') continue; // non-stop only

          final airlineCode = cols[0].trim().toUpperCase();
          final srcCode = cols[2].trim().toUpperCase();
          final dstCode = cols[4].trim().toUpperCase();
          final equip = cols[8].trim().toUpperCase();

          final airline = _airlines[airlineCode];
          final origApt =
              (_airportsByIata[srcCode] ?? _airports[srcCode])
                  as Map<String, dynamic>?;
          final destApt =
              (_airportsByIata[dstCode] ?? _airports[dstCode])
                  as Map<String, dynamic>?;
          if (airline == null || origApt == null || destApt == null) continue;

          final depIcao = (origApt['icao'] ?? srcCode).toString().toUpperCase();
          final arrIcao = (destApt['icao'] ?? dstCode).toString().toUpperCase();
          if (depIcao == arrIcao) continue;

          final airlineIcao = airline['icao']!;
          if (!seen.add('$airlineIcao-$depIcao-$arrIcao')) continue;

          final oLat = (origApt['lat'] as num).toDouble();
          final oLon = (origApt['lon'] as num).toDouble();
          final dLat = (destApt['lat'] as num).toDouble();
          final dLon = (destApt['lon'] as num).toDouble();
          final distNm = _haversineNm(oLat, oLon, dLat, dLon);
          if (distNm < 45) continue;

          final equipToken = equip
              .split(' ')
              .firstWhere((t) => t.length == 3, orElse: () => '');
          final acIcao = _mapOpenFlightsEquip(equipToken, distNm);
          final category = _categoryForAircraft(acIcao, distNm);
          final blockMins = ((distNm / 445.0) * 60).round() + 30;
          final oCountry = (origApt['country'] ?? '').toString().toUpperCase();
          final dCountry = (destApt['country'] ?? '').toString().toUpperCase();
          final fType = oCountry == dCountry
              ? 'Domestic'
              : (distNm >= 2500 ? 'Transcontinental' : 'International');

          final fltDigits = '${100 + _random.nextInt(899)}';
          final voiceBase = airline['callsign']!;

          _fallbackRoutes.add({
            'callsign': '$airlineIcao$fltDigits',
            'telephony': '$voiceBase $fltDigits',
            'telephony_base': voiceBase,
            'airline_name': airline['name']!,
            'aircraft_icao': acIcao,
            'aircraft_name': acIcao,
            'category': category,
            'flight_type': fType,
            'distance_nm': distNm,
            'block_minutes': blockMins,
            'source': 'openflights_fallback',
            'route_fact':
                '${airline['name']} scheduled route between ${origApt['city']} ($depIcao) and ${destApt['city']} ($arrIcao).',
            'origin_icao': depIcao,
            'origin_name': (origApt['name'] ?? depIcao).toString(),
            'origin_city': (origApt['city'] ?? depIcao).toString(),
            'origin_region':
                (origApt['region'] ?? _regionFromCountry(oCountry, ''))
                    .toString(),
            'origin_lat': oLat,
            'origin_lon': oLon,
            'origin_elev': ((origApt['elevation'] as num?) ?? 0).round(),
            'origin_rwy': 'AUTO',
            'dest_icao': arrIcao,
            'dest_name': (destApt['name'] ?? arrIcao).toString(),
            'dest_city': (destApt['city'] ?? arrIcao).toString(),
            'dest_region':
                (destApt['region'] ?? _regionFromCountry(dCountry, ''))
                    .toString(),
            'dest_lat': dLat,
            'dest_lon': dLon,
            'dest_elev': ((destApt['elevation'] as num?) ?? 0).round(),
            'dest_rwy': 'AUTO',
          });
        }
        print('Loaded ${_fallbackRoutes.length} OpenFlights fallback routes');
      }
    } catch (e) {
      print('Fallback routes load error: $e');
    } finally {
      _fallbackLoaded = true;
    }
  }

  // ---------------------------------------------------------------------------
  // 5. RANDOM FLIGHT DISPATCH (AeroDataBox Primary -> OpenFlights Fallback)
  // ---------------------------------------------------------------------------
  Future<Map<String, dynamic>?> getRandomFlight({
    String? origin,
    String? destination,
    String? originRegion,
    String? destRegion,
    String? airline,
    List<String>? aircraftList,
    List<String>? categories,
    String? flightType,
    int? maxMinutes,
    int? maxDistance,
    int? minMinutes,
    int? minDistance,
  }) async {
    await _ensureAirportsLoaded();
    await _ensureFallbackRoutesLoaded();

    // 1. Try live AeroDataBox departures first
    final liveFlight = await _tryAeroDataBoxFlight(
      origin: origin,
      destination: destination,
      originRegion: originRegion,
      destRegion: destRegion,
      airline: airline,
      aircraftList: aircraftList,
      categories: categories,
      flightType: flightType,
      maxMinutes: maxMinutes,
      maxDistance: maxDistance,
    );
    if (liveFlight != null) return liveFlight;

    // 2. Fallback to OpenFlights routes
    if (_fallbackRoutes.isEmpty) return null;

    final matches = _fallbackRoutes.where((f) {
      return _matchesFilters(
        f,
        origin: origin,
        destination: destination,
        originRegion: originRegion,
        destRegion: destRegion,
        airline: airline,
        aircraftList: aircraftList,
        categories: categories,
        flightType: flightType,
        maxMinutes: maxMinutes,
        maxDistance: maxDistance,
      );
    }).toList();

    if (matches.isEmpty) return null;
    return matches[_random.nextInt(matches.length)];
  }

  Future<Map<String, dynamic>?> _tryAeroDataBoxFlight({
    String? origin,
    String? destination,
    String? originRegion,
    String? destRegion,
    String? airline,
    List<String>? aircraftList,
    List<String>? categories,
    String? flightType,
    int? maxMinutes,
    int? maxDistance,
  }) async {
    String depIcao;
    if (origin != null && origin.isNotEmpty) {
      depIcao = origin.toUpperCase();
    } else if (originRegion != null &&
        _hubsByRegion.containsKey(originRegion)) {
      final pool = _hubsByRegion[originRegion]!;
      depIcao = pool[_random.nextInt(pool.length)];
    } else {
      depIcao = _allHubs[_random.nextInt(_allHubs.length)];
    }

    final departures = await _networkService.getAirportDepartures(depIcao);
    if (departures.isEmpty) {
      print(
        'AeroDataBox unavailable or no match for $depIcao; using OpenFlights fallback.',
      );
      return null;
    }

    final normalized = <Map<String, dynamic>>[];

    for (final item in departures) {
      final f = item as Map<String, dynamic>;
      final arrival = (f['arrival'] as Map<String, dynamic>?) ?? {};
      final arrAirport = (arrival['airport'] as Map<String, dynamic>?) ?? {};
      final arrIcao = (arrAirport['icao'] ?? '').toString().toUpperCase();
      if (arrIcao.length != 4 || arrIcao == depIcao) continue;

      final origApt = _airports[depIcao] as Map<String, dynamic>?;
      final destApt = _airports[arrIcao] as Map<String, dynamic>?;
      if (origApt == null || destApt == null) continue;

      final oLat = (origApt['lat'] as num).toDouble();
      final oLon = (origApt['lon'] as num).toDouble();
      final dLat = (destApt['lat'] as num).toDouble();
      final dLon = (destApt['lon'] as num).toDouble();
      final distNm = _haversineNm(oLat, oLon, dLat, dLon);
      if (distNm < 40) continue;

      final blockMins = ((distNm / 445.0) * 60).round() + 30;
      final airlineData = (f['airline'] as Map<String, dynamic>?) ?? {};
      final aircraft = (f['aircraft'] as Map<String, dynamic>?) ?? {};
      final departure = (f['departure'] as Map<String, dynamic>?) ?? {};

      final acModel = (aircraft['model'] ?? 'Boeing 737-800').toString();
      final acIcao = _mapModelToIcao(acModel, distNm);
      final category = _categoryForAircraft(acIcao, distNm);

      final oCountry = (origApt['country'] ?? '').toString().toUpperCase();
      final dCountry = (destApt['country'] ?? '').toString().toUpperCase();
      final fType = oCountry == dCountry
          ? 'Domestic'
          : (distNm >= 2500 ? 'Transcontinental' : 'International');

      final rawNumber = (f['number'] ?? '').toString().replaceAll(' ', '');
      final airlineIcao = (airlineData['icao'] ?? '').toString().toUpperCase();
      final rawCallsign = (f['callSign'] ?? '').toString().trim().toUpperCase();
      final flightDigits = rawNumber.replaceAll(RegExp(r'[^0-9]'), '');

      final callsign = rawCallsign.isNotEmpty
          ? rawCallsign
          : (airlineIcao.isNotEmpty && flightDigits.isNotEmpty
                ? '$airlineIcao$flightDigits'
                : (rawNumber.isNotEmpty ? rawNumber : 'FLT101'));

      final airlineName = (airlineData['name'] ?? 'Commercial Airline')
          .toString();
      final callsignPrefix = callsign.length >= 3
          ? callsign.substring(0, 3)
          : '';
      final airlineRecord = _airlines[airlineIcao] ?? _airlines[callsignPrefix];
      final voiceCallsign =
          _telephonyOverrides[airlineIcao] ??
          _telephonyOverrides[callsignPrefix] ??
          airlineRecord?['callsign'] ??
          airlineName.toUpperCase();
      final suffix =
          callsign.length > 3 && callsignPrefix == airlineRecord?['icao']
          ? callsign.substring(3)
          : (flightDigits.isNotEmpty ? flightDigits : rawNumber);

      final depRunway = (departure['runway'] ?? '').toString().trim();
      final arrRunway = (arrival['runway'] ?? '').toString().trim();
      final schedDep = ((departure['scheduledTime'] as Map?)?['utc'] ?? '')
          .toString();
      final schedArr = ((arrival['scheduledTime'] as Map?)?['utc'] ?? '')
          .toString();

      normalized.add({
        'callsign': callsign,
        'telephony': '$voiceCallsign $suffix'.trim(),
        'telephony_base': voiceCallsign,
        'airline_name': airlineName,
        'aircraft_icao': acIcao,
        'aircraft_name': acModel,
        'category': category,
        'flight_type': fType,
        'distance_nm': distNm,
        'block_minutes': blockMins,
        'source': 'aerodatabox',
        'route_fact':
            'Live AeroDataBox schedule: $airlineName flight $rawNumber ($depIcao ➔ $arrIcao)'
            '${schedDep.isNotEmpty ? ' • STD $schedDep' : ''}'
            '${schedArr.isNotEmpty ? ' / STA $schedArr' : ''}.',
        'origin_icao': depIcao,
        'origin_name': (origApt['name'] ?? depIcao).toString(),
        'origin_city': (origApt['city'] ?? depIcao).toString(),
        'origin_region': (origApt['region'] ?? _regionFromCountry(oCountry, ''))
            .toString(),
        'origin_lat': oLat,
        'origin_lon': oLon,
        'origin_elev': ((origApt['elevation'] as num?) ?? 0).round(),
        'origin_rwy': depRunway.isNotEmpty ? depRunway : 'AUTO',
        'dest_icao': arrIcao,
        'dest_name': (destApt['name'] ?? arrIcao).toString(),
        'dest_city': (destApt['city'] ?? arrIcao).toString(),
        'dest_region': (destApt['region'] ?? _regionFromCountry(dCountry, ''))
            .toString(),
        'dest_lat': dLat,
        'dest_lon': dLon,
        'dest_elev': ((destApt['elevation'] as num?) ?? 0).round(),
        'dest_rwy': arrRunway.isNotEmpty ? arrRunway : 'AUTO',
      });
    }

    final matches = normalized.where((f) {
      return _matchesFilters(
        f,
        origin: origin,
        destination: destination,
        originRegion: originRegion,
        destRegion: destRegion,
        airline: airline,
        aircraftList: aircraftList,
        categories: categories,
        flightType: flightType,
        maxMinutes: maxMinutes,
        maxDistance: maxDistance,
      );
    }).toList();

    if (matches.isEmpty) {
      print(
        'AeroDataBox unavailable or no match for $depIcao; using OpenFlights fallback.',
      );
      return null;
    }

    return matches[_random.nextInt(matches.length)];
  }

  // ---------------------------------------------------------------------------
  // 6. HELPERS
  // ---------------------------------------------------------------------------
  bool _matchesFilters(
    Map<String, dynamic> f, {
    String? origin,
    String? destination,
    String? originRegion,
    String? destRegion,
    String? airline,
    List<String>? aircraftList,
    List<String>? categories,
    String? flightType,
    int? maxMinutes,
    int? maxDistance,
  }) {
    if (origin != null &&
        origin.isNotEmpty &&
        f['origin_icao'] != origin.toUpperCase()) {
      return false;
    }
    if (destination != null &&
        destination.isNotEmpty &&
        f['dest_icao'] != destination.toUpperCase()) {
      return false;
    }
    if (originRegion != null &&
        originRegion.isNotEmpty &&
        f['origin_region'] != originRegion) {
      return false;
    }
    if (destRegion != null &&
        destRegion.isNotEmpty &&
        f['dest_region'] != destRegion) {
      return false;
    }
    if (airline != null && airline.isNotEmpty) {
      final wanted = airline
          .split(',')
          .map((e) => e.trim().toUpperCase())
          .where((e) => e.isNotEmpty)
          .toList();
      if (wanted.isNotEmpty) {
        final csPrefix = (f['callsign'] ?? '').toString().toUpperCase();
        if (!wanted.any((code) => csPrefix.startsWith(code))) return false;
      }
    }
    if (aircraftList != null && aircraftList.isNotEmpty) {
      if (!aircraftList.contains(f['aircraft_icao'])) return false;
    }
    if (categories != null && categories.isNotEmpty) {
      if (!categories.contains(f['category'])) return false;
    }
    if (flightType != null &&
        flightType.isNotEmpty &&
        f['flight_type'] != flightType) {
      return false;
    }
    if (maxMinutes != null) {
      final blockMins = f['block_minutes'] as int;
      final tolerance = (maxMinutes * 0.25).round().clamp(30, 90);
      if (blockMins < maxMinutes - tolerance ||
          blockMins > maxMinutes + tolerance) {
        return false;
      }
    }
    if (maxDistance != null) {
      final distNm = f['distance_nm'] as int;
      final tolerance = (maxDistance * 0.25).round().clamp(150, 600);
      if (distNm < maxDistance - tolerance ||
          distNm > maxDistance + tolerance) {
        return false;
      }
    }
    return true;
  }

  List<String> _parseCsvLine(String line) {
    final result = <String>[];
    final buffer = StringBuffer();
    var inQuotes = false;

    for (var i = 0; i < line.length; i++) {
      final char = line[i];
      if (char == '"') {
        inQuotes = !inQuotes;
      } else if (char == ',' && !inQuotes) {
        result.add(buffer.toString().trim());
        buffer.clear();
      } else {
        buffer.write(char);
      }
    }
    result.add(buffer.toString().trim());
    return result;
  }

  String _mapOpenFlightsEquip(String equip, int distNm) {
    switch (equip) {
      case '318':
        return 'A318';
      case '319':
        return 'A319';
      case '320':
        return 'A320';
      case '321':
        return 'A321';
      case '32N':
        return 'A20N';
      case '32Q':
        return 'A21N';
      case '332':
        return 'A332';
      case '333':
        return 'A333';
      case '339':
        return 'A339';
      case '359':
        return 'A359';
      case '35K':
        return 'A35K';
      case '380':
      case '388':
        return 'A388';
      case '737':
        return 'B737';
      case '738':
        return 'B738';
      case '739':
        return 'B739';
      case '7M8':
        return 'B38M';
      case '763':
        return 'B763';
      case '772':
        return 'B772';
      case '77W':
      case '773':
        return 'B77W';
      case '788':
        return 'B788';
      case '789':
        return 'B789';
      case '78X':
        return 'B78X';
      case '744':
        return 'B744';
      case '748':
        return 'B748';
      case '77F':
        return 'B77F';
      case 'E75':
        return 'E75L';
      case 'E90':
        return 'E190';
      case 'E95':
        return 'E195';
      case 'CR9':
        return 'CRJ9';
      case 'DH4':
        return 'DH8D';
      case 'AT7':
        return 'AT76';
      default:
        return distNm >= 2600 ? 'B789' : 'B738';
    }
  }

  String _mapModelToIcao(String model, int distNm) {
    final m = model.toUpperCase();
    if (m.contains('MAX 8') || m.contains('737-8 ')) return 'B38M';
    if (m.contains('MAX 9') || m.contains('737-9 ')) return 'B39M';
    if (m.contains('737-900')) return 'B739';
    if (m.contains('737-800')) return 'B738';
    if (m.contains('737-700')) return 'B737';
    if (m.contains('737')) return 'B738';
    if (m.contains('757-300')) return 'B753';
    if (m.contains('757') && m.contains('F')) return 'B75F';
    if (m.contains('757')) return 'B752';
    if (m.contains('767-400')) return 'B764';
    if (m.contains('767') && m.contains('F')) return 'B76F';
    if (m.contains('767')) return 'B763';
    if (m.contains('777F') || m.contains('777-200F')) return 'B77F';
    if (m.contains('777-300')) return 'B77W';
    if (m.contains('777')) return 'B772';
    if (m.contains('787-10')) return 'B78X';
    if (m.contains('787-9')) return 'B789';
    if (m.contains('787')) return 'B788';
    if (m.contains('747') && m.contains('F')) return 'B74F';
    if (m.contains('747-8')) return 'B748';
    if (m.contains('747')) return 'B744';
    if (m.contains('A220-100') || m.contains('CS100')) return 'BCS1';
    if (m.contains('A220') || m.contains('CS300')) return 'BCS3';
    if (m.contains('A321NEO') ||
        m.contains('A321-271N') ||
        m.contains('A321-251N')) {
      return 'A21N';
    }
    if (m.contains('A321')) return 'A321';
    if (m.contains('A320NEO') ||
        m.contains('A320-271N') ||
        m.contains('A320-251N')) {
      return 'A20N';
    }
    if (m.contains('A320')) return 'A320';
    if (m.contains('A319')) return 'A319';
    if (m.contains('A318')) return 'A318';
    if (m.contains('A330-900') || m.contains('A330NEO')) return 'A339';
    if (m.contains('A330-300')) return 'A333';
    if (m.contains('A330')) return 'A332';
    if (m.contains('A340-600')) return 'A346';
    if (m.contains('A340')) return 'A343';
    if (m.contains('A350-1000')) return 'A35K';
    if (m.contains('A350')) return 'A359';
    if (m.contains('A380')) return 'A388';
    if (m.contains('A300')) return 'A306';
    if (m.contains('E195') || m.contains('195')) return 'E195';
    if (m.contains('E190') || m.contains('190')) return 'E190';
    if (m.contains('E175') || m.contains('175')) return 'E75L';
    if (m.contains('E170') || m.contains('170')) return 'E170';
    if (m.contains('CRJ-1000')) return 'CRJX';
    if (m.contains('CRJ-900')) return 'CRJ9';
    if (m.contains('CRJ')) return 'CRJ7';
    if (m.contains('ATR 72') || m.contains('ATR72')) return 'AT76';
    if (m.contains('ATR 42') || m.contains('ATR42')) return 'AT45';
    if (m.contains('DASH 8') || m.contains('Q400') || m.contains('DHC-8')) {
      return 'DH8D';
    }
    if (m.contains('MD-11')) return 'MD11';
    return distNm >= 2600 ? 'B789' : 'B738';
  }

  String _categoryForAircraft(String icao, int distNm) {
    const jumbo = {'A388', 'B744', 'B748'};
    const wide = {
      'A332',
      'A333',
      'A339',
      'A343',
      'A346',
      'A359',
      'A35K',
      'B763',
      'B764',
      'B772',
      'B77W',
      'B788',
      'B789',
      'B78X',
    };
    const regional = {
      'AT45',
      'AT76',
      'BCS1',
      'BCS3',
      'CRJ7',
      'CRJ9',
      'CRJX',
      'DH8D',
      'E170',
      'E190',
      'E195',
      'E75L',
      'RJ1H',
      'SF34',
    };
    const freighter = {'A306', 'B74F', 'B75F', 'B76F', 'B77F', 'MD11'};

    if (freighter.contains(icao)) return 'Freighter';
    if (jumbo.contains(icao)) return 'Jumbo';
    if (wide.contains(icao)) return 'Wide-body';
    if (regional.contains(icao)) return 'Regional Jets';
    return distNm >= 3200 ? 'Wide-body' : 'Narrow-body';
  }

  int _haversineNm(double lat1, double lon1, double lat2, double lon2) {
    const rNm = 3440.065;
    final dLat = _toRad(lat2 - lat1);
    final dLon = _toRad(lon2 - lon1);
    final a =
        sin(dLat / 2) * sin(dLat / 2) +
        cos(_toRad(lat1)) * cos(_toRad(lat2)) * sin(dLon / 2) * sin(dLon / 2);
    final c = 2 * atan2(sqrt(a), sqrt(1 - a));
    return (rNm * c).round();
  }

  double _toRad(double deg) => deg * (pi / 180.0);

  String _regionFromCountry(String country, String continent) {
    const middleEast = {
      'IL',
      'AE',
      'SA',
      'QA',
      'JO',
      'KW',
      'BH',
      'OM',
      'LB',
      'EG',
      'TR',
      'CY',
    };
    if (middleEast.contains(country)) return 'Middle East';
    if (continent == 'NA') return 'North America';
    if (continent == 'SA') return 'South America';
    if (continent == 'AS') return 'Asia';
    if (continent == 'AF') return 'Africa';
    if (continent == 'OC') return 'Oceania';
    if (continent == 'EU') return 'Europe';

    const northAmerica = {'US', 'CA', 'MX'};
    const asia = {
      'JP',
      'CN',
      'HK',
      'SG',
      'KR',
      'TH',
      'IN',
      'MY',
      'TW',
      'PH',
      'ID',
      'VN',
    };
    if (northAmerica.contains(country)) return 'North America';
    if (asia.contains(country)) return 'Asia';
    return 'Europe';
  }
}

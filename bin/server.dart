import 'dart:convert';
import 'dart:io';

import 'package:shelf/shelf.dart';
import 'package:shelf/shelf_io.dart';
import 'package:shelf_router/shelf_router.dart';

import 'package:directto/repositories/flight_repository.dart';
import 'package:directto/services/weather_service.dart';
import 'package:directto/services/network_service.dart';

final _networkService = NetworkService();
final _flightRepo = FlightRepository(_networkService);
final _weatherService = WeatherService();

final _router = Router()
  ..get('/', (Request req) async {
  final file = File('client/index.html');
  if (!await file.exists()) {
    return Response.notFound('client/index.html not found');
  }
  return Response.ok(
    await file.readAsString(),
    headers: {'Content-Type': 'text/html; charset=utf-8'},
  );
})
  ..get('/echo/<value>', (Request req) {
    final value = req.params['value'] ?? '';
    return Response.ok('$value\n');
  })
  ..get('/api/health', (Request req) {
    return Response.ok(
      jsonEncode({'status': 'ok', 'service': 'DIRECTTO API'}),
      headers: {'Content-Type': 'application/json'},
    );
  })
  ..get('/api/countries', (Request req) async {
    final countries = await _flightRepo.getCountries();
    return Response.ok(
      jsonEncode(countries),
      headers: {'Content-Type': 'application/json'},
    );
  })
  ..get('/api/airports', (Request req) async {
    final airports = await _flightRepo.getAirports();
    return Response.ok(
      jsonEncode(airports),
      headers: {'Content-Type': 'application/json'},
    );
  })
  ..get('/api/airlines', (Request req) async {
    final airlines = await _flightRepo.getAirlines();
    return Response.ok(jsonEncode(airlines), headers: {'Content-Type': 'application/json'});
  })
  ..get('/api/aircraft', (Request req) async {
    final aircraft = await _flightRepo.getAircraftCatalog();
    return Response.ok(
      jsonEncode(aircraft),
      headers: {'Content-Type': 'application/json'},
    );
  })
  ..get('/api/flights/random', _handleRandomFlight)
  ..get('/api/network/vatsim', _handleVatsimFeed)
  ..get('/api/network/ivao', _handleIvaoFeed);

Future<Response> _handleRandomFlight(Request req) async {
  final params = req.url.queryParameters;

  final flight = await _flightRepo.getRandomFlight(
    origin: params['origin'],
    destination: params['destination'],
    originRegion: params['originRegion'],
    destRegion: params['destRegion'],
    airline: params['airline'],
    aircraftList: params['aircraft']
        ?.split(',')
        .where((e) => e.trim().isNotEmpty)
        .map((e) => e.trim().toUpperCase())
        .toList(),
    categories: params['category']
        ?.split(',')
        .where((e) => e.trim().isNotEmpty)
        .toList(),
    flightType: params['flightType'],
    maxMinutes: int.tryParse(params['maxMinutes'] ?? ''),
    maxDistance: int.tryParse(params['maxDistance'] ?? ''),
  );

  if (flight == null) {
    return Response.notFound(
      jsonEncode({'error': 'No matching flights found'}),
      headers: {'Content-Type': 'application/json'},
    );
  }

  final metars = await Future.wait([
    _weatherService.getMetar(flight['origin_icao'].toString()),
    _weatherService.getMetar(flight['dest_icao'].toString()),
  ]);

  return Response.ok(
    jsonEncode({...flight, 'origin_metar': metars[0], 'dest_metar': metars[1]}),
    headers: {'Content-Type': 'application/json'},
  );
}

Future<Response> _handleVatsimFeed(Request req) async {
  final feed = await _networkService.getVatsimSummary();
  return Response.ok(
    jsonEncode(feed),
    headers: {'Content-Type': 'application/json'},
  );
}

Future<Response> _handleIvaoFeed(Request req) async {
  final feed = await _networkService.getIvaoSummary();
  return Response.ok(
    jsonEncode(feed),
    headers: {'Content-Type': 'application/json'},
  );
}

Middleware _corsMiddleware() {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Origin, Content-Type',
  };
  return createMiddleware(
    requestHandler: (req) =>
        req.method == 'OPTIONS' ? Response.ok('', headers: headers) : null,
    responseHandler: (res) => res.change(headers: headers),
  );
}

void main() async {
  final port = int.tryParse(Platform.environment['PORT'] ?? '') ?? 8080;
  final handler = Pipeline()
      .addMiddleware(logRequests())
      .addMiddleware(_corsMiddleware())
      .addHandler(_router.call);

  final server = await serve(handler, InternetAddress.anyIPv4, port);
  print('DIRECTTO API running on http://localhost:${server.port}');
}


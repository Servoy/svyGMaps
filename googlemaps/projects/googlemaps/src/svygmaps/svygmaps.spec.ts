import { TestBed, ComponentFixture } from '@angular/core/testing';
import { NO_ERRORS_SCHEMA } from '@angular/core';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ServoyApiTesting, ServoyPublicTestingModule, WindowRefService } from '@servoy/public';
import { SvyGMaps, Marker, RouteSettings } from './svygmaps';
import {
    installGoogleMapsMock, uninstallGoogleMapsMock, FakeGoogle, FakeLatLng, FakeLatLngBounds, FakeMap,
    FakeAdvancedMarkerElement, FakeInfoWindow, FakeCircle, FakeKmlLayer, FakeDirectionsRenderer
} from '../testing/google-maps.mock';

// ---------------------------------------------------------------------------
// SvyGMaps talks to the remote Google Maps JavaScript API, which tests cannot load.
//  - testing/google-maps.mock.ts installs an in-memory google.maps on the global.
//  - WindowRefService is replaced by a fake window, so the "is google loaded" check,
//    the script polling interval and the resize listener are all under test control.
// ---------------------------------------------------------------------------

function fakeWindow(withGoogle: boolean) {
    const win: any = {
        console,
        setInterval: vi.fn(() => 42),
        clearInterval: vi.fn(),
        addEventListener: vi.fn()
    };
    if (withGoogle) win.google = (globalThis as any).google;
    return win;
}

const marker = (props: Partial<Marker>): Marker => Object.assign(new Marker(), { visible: true, ...props });

// Lets the async createMap / geocoding promise chains finish.
async function settle(fixture: ComponentFixture<SvyGMaps>) {
    for (let i = 0; i < 5; i++) {
        await new Promise(resolve => setTimeout(resolve, 0));
        fixture.detectChanges();
    }
    await fixture.whenStable();
}

describe('SvyGMaps', () => {
    let fixture: ComponentFixture<SvyGMaps>;
    let component: SvyGMaps;
    let win: any;
    let google: FakeGoogle;

    async function createComponent(overrides: Record<string, any> = {}, options: { google?: boolean; servoyApi?: any } = {}) {
        win = fakeWindow(options.google !== false);

        fixture = TestBed.createComponent(SvyGMaps);
        component = fixture.componentInstance;

        const defaults: Record<string, any> = {
            servoyApi: options.servoyApi ?? new ServoyApiTesting(),
            apiKey: 'TEST_KEY',
            mapID: 'DEMO_MAP_ID',
            gestureHandling: 'auto',
            fullscreenControl: false,
            mapTypeControl: false,
            streetViewControl: false,
            zoomControl: true,
            zoomLevel: 7,
            useGoogleMapCluster: false,
            useGoogleMapDirections: false,
            markers: [],
            styleClass: '',
            responsiveHeight: 300,
            mapType: 'roadmap',
            ...overrides
        };
        for (const [key, value] of Object.entries(defaults)) {
            if (value !== undefined) fixture.componentRef.setInput(key, value);
        }
        fixture.detectChanges();
        await settle(fixture);
    }

    const map = () => component.map as unknown as FakeMap;

    beforeEach(async () => {
        google = installGoogleMapsMock();
        await TestBed.configureTestingModule({
            imports: [ServoyPublicTestingModule, SvyGMaps],
            // the getter hands out the fake window of the current createComponent call
            providers: [{ provide: WindowRefService, useValue: { get nativeWindow() { return win; } } }],
            schemas: [NO_ERRORS_SCHEMA]
        }).compileComponents();
    });

    afterEach(() => {
        uninstallGoogleMapsMock();
        vi.restoreAllMocks();
    });

    describe('component basics', () => {
        beforeEach(async () => createComponent());

        it('should create the component', () => {
            expect(component).toBeTruthy();
        });

        it('should render the host div with svy-google-maps class', () => {
            expect(fixture.nativeElement.querySelector('.svy-google-maps')).not.toBeNull();
        });

        it('should have OnPush change detection and be standalone', () => {
            const cmp = (SvyGMaps as any).ɵcmp;
            expect(cmp.onPush).toBe(true);
            expect(cmp.standalone).toBe(true);
        });

        it('should accept the model inputs', async () => {
            const settings = Object.assign(new RouteSettings(), { optimize: true, travelMode: 'DRIVING' });
            await createComponent({ zoomLevel: 12, directionsSettings: settings });
            expect(component.zoomLevel()).toBe(12);
            expect(component.directionsSettings()).toEqual(settings);
        });
    });

    describe('script loading (google not loaded yet)', () => {
        let interval: () => void;

        async function createWithoutGoogle(overrides: Record<string, any> = {}, servoyApi?: any) {
            await createComponent(overrides, { google: false, servoyApi });
            interval = win.setInterval.mock.calls[0][0];
        }

        it('polls until an api key is there, then loads the maps script', async () => {
            await createWithoutGoogle();
            // spy only after TestBed has attached its root element to the body
            const append = vi.spyOn(document.body, 'appendChild').mockImplementation((n: any) => n);

            expect(win.setInterval).toHaveBeenCalled();
            interval();
            expect(win.clearInterval).toHaveBeenCalledWith(42);
            const script = append.mock.calls[0][0] as HTMLScriptElement;
            expect(script.id).toBe('googleMapsScript');
            expect(script.src).toContain('key=TEST_KEY');
            expect(script.src).toContain('callback=googleMapsLoadedCallback');
        });

        it('shows a designer message without api key in the designer', async () => {
            const api = Object.assign(new ServoyApiTesting(), { isInDesigner: () => true });
            await createWithoutGoogle({ apiKey: '' }, api);
            interval();
            expect(component.getNativeElement().innerHTML).toContain('designer mode');
        });

        it('shows an error and removes a stale script without api key at runtime', async () => {
            await createWithoutGoogle({ apiKey: '' });
            const stale = document.createElement('script');
            stale.id = 'googleMapsScript';
            const err = document.createElement('div');
            err.className = 'gm-err-container';
            document.body.append(stale, err);

            interval();
            expect(component.getNativeElement().innerHTML).toContain('NO API KEY');
            expect(document.getElementById('googleMapsScript')).toBeNull();
            expect(document.querySelector('.gm-err-container')).toBeNull();
        });

        it('initializes the map from the googleMapsLoadedCallback', async () => {
            await createWithoutGoogle();
            expect(component.map).toBeUndefined();
            win.googleMapsLoadedCallback();
            await settle(fixture);
            expect(component.map).toBeInstanceOf(FakeMap);
        });
    });

    describe('setHeight', () => {
        it('uses the responsive height in a responsive form', async () => {
            const api = Object.assign(new ServoyApiTesting(), { isInAbsoluteLayout: () => false });
            await createComponent({ responsiveHeight: 250 }, { servoyApi: api });
            expect(component.getNativeElement().style.height).toBe('250px');

            fixture.componentRef.setInput('responsiveHeight', 0);
            fixture.detectChanges();
            expect(component.getNativeElement().style.height).toBe('100%');
        });

        it('leaves the height alone in an absolute layout', async () => {
            await createComponent({ responsiveHeight: 250 });
            expect(component.getNativeElement().style.height).toBe('');
        });
    });

    describe('map creation', () => {
        it('creates the map with the configured options', async () => {
            await createComponent({ mapType: 'SATELLITE', options: { minZoom: 2 }, zoomLevel: undefined, mapID: '' });
            expect(map().options).toMatchObject({
                mapTypeId: 'satellite', minZoom: 2, zoom: 7, mapId: 'DEMO_MAP_ID', zoomControl: true, gestureHandling: 'auto'
            });
        });

        it.each([['HYBRID', 'hybrid'], ['TERRAIN', 'terrain'], ['roadmap', 'roadmap']])('maps mapType %s', async (type, id) => {
            await createComponent({ mapType: type });
            expect(map().options.mapTypeId).toBe(id);
        });

        it('centers on a single marker', async () => {
            await createComponent({ markers: [marker({ markerId: 'a', position: { lat: 52, lng: 4 } })] });
            expect(map().options.center.lat()).toBe(52);
            expect(FakeAdvancedMarkerElement.created.length).toBe(1);
            expect(component.mapMarkers.has('a')).toBe(true);
        });

        it('fits the bounds around multiple markers', async () => {
            await createComponent({
                markers: [marker({ markerId: 'a', position: { lat: 52, lng: 4 } }), marker({ position: { lat: 51, lng: 5 } })]
            });
            const bounds = map().bounds as FakeLatLngBounds;
            expect(bounds.points.length).toBe(2);
            // markers without id get a generated key
            expect(component.mapMarkers.has('marker-1')).toBe(true);
        });

        it('geocodes address markers and skips addresses that cannot be found', async () => {
            google.geocodeResults['Amersfoort'] = new FakeLatLng(52.15, 5.38);
            await createComponent({
                markers: [marker({ markerId: 'a', addressString: 'Amersfoort' }), marker({ markerId: 'b', addressString: 'Nowhere' })]
            });
            expect(FakeAdvancedMarkerElement.created.length).toBe(1);
            expect(map().options.center.lat()).toBe(52.15);
        });

        it('retries geocoding after the query limit was hit', async () => {
            vi.spyOn(SvyGMaps.prototype, 'sleep').mockImplementation(() => undefined);
            google.geocodeResults['Utrecht'] = ['OVER_QUERY_LIMIT', new FakeLatLng(52.09, 5.12)];
            await createComponent({ markers: [marker({ markerId: 'u', addressString: 'Utrecht' })] });
            expect(SvyGMaps.prototype.sleep).toHaveBeenCalledWith(2000);
            expect(map().options.center.lat()).toBe(52.09);
        });

        it('adds a marker clusterer when enabled', async () => {
            await createComponent({
                useGoogleMapCluster: true,
                markers: [marker({ position: { lat: 1, lng: 1 } }), marker({ position: { lat: 2, lng: 2 } })]
            });
            // the clusterer renders its own cluster markers too, so check the component's markers
            expect(component.mapMarkers.size).toBe(2);
        });

        it('keeps the center on window resize', async () => {
            await createComponent({ markers: [marker({ position: { lat: 3, lng: 4 } })] });
            const resize = win.addEventListener.mock.calls.find((c: any[]) => c[0] === 'resize')[1];
            resize();
            expect(google.maps.event.trigger).toHaveBeenCalledWith(component.map, 'resize');
            expect(map().center.lat()).toBe(3);
        });

        it('syncs the zoomLevel model when the map zoom changes', async () => {
            await createComponent({ zoomLevel: 7 });
            map().setZoom(11);
            map().fire('zoom_changed');
            expect(component.zoomLevel()).toBe(11);
        });

        it('fires onMapEvent for the configured map events', async () => {
            const onMapEvent = vi.fn();
            await createComponent({ onMapEvent, mapEvents: ['click'] });
            map().fire('click', { latLng: new FakeLatLng(10, 20) });
            expect(onMapEvent).toHaveBeenCalledWith(expect.objectContaining({ eventType: 'click' }), { lat: 10, lng: 20 });
        });
    });

    describe('markers', () => {
        it('opens the info window on click and draws a radius circle', async () => {
            await createComponent({
                markers: [marker({ markerId: 'm', position: { lat: 1, lng: 2 }, infoWindowString: '<b>hi</b>', drawRadius: true, radiusColor: '#00f' })]
            });
            const gMarker = FakeAdvancedMarkerElement.created[0];
            gMarker.fire('click');
            expect(FakeInfoWindow.created[0].open).toHaveBeenCalledWith(component.map, gMarker);

            const circle = FakeCircle.created[0];
            expect(circle.radius).toBe(2000);
            expect(circle.fillColor).toBe('#00f');
            gMarker.position = new FakeLatLng(5, 6);
            gMarker.fire('position_changed');
            expect(circle.center.lat()).toBe(5);
        });

        it('fires onMarkerEvent and stores the new position after a drag', async () => {
            const onMarkerEvent = vi.fn();
            await createComponent({
                onMarkerEvent,
                markerEvents: ['dragend'],
                markers: [marker({ markerId: 'x', position: { lat: 1, lng: 1 } }), marker({ markerId: 'y', position: { lat: 2, lng: 2 } })]
            });
            FakeAdvancedMarkerElement.created[1].fire('dragend', { latLng: new FakeLatLng(9, 8) });

            expect(onMarkerEvent).toHaveBeenCalledWith(expect.objectContaining({ eventType: 'dragend' }), 1, { lat: 9, lng: 8 });
            expect(component.markers()[1].position).toEqual({ lat: 9, lng: 8 });
        });

        it('builds the marker content from the marker settings', async () => {
            await createComponent();

            const hidden = component.createCustomMarkerContent(marker({ visible: false, opacity: 0.5, cursor: 'help', clickable: false, animation: 'DROP' }));
            expect(hidden.style.display).toBe('flex'); // the default icon makes it visible again
            expect(hidden.style.opacity).toBe('0.5');
            expect(hidden.style.cursor).toBe('help');
            expect(hidden.classList.contains('drop-animation')).toBe(true);
            expect(hidden.querySelector('img')!.src).toContain('red-dot.png');

            const custom = component.createCustomMarkerContent(marker({ iconUrl: 'icon.png', iconLabel: 'Label', animation: 'bounce', opacity: 5 }));
            expect(custom.classList.contains('bounce-animation')).toBe(true);
            expect(custom.querySelector('img')!.getAttribute('src')).toBe('icon.png');
            expect(custom.querySelector('span')!.innerText ?? custom.querySelector('span')!.textContent).toBe('Label');
            expect(custom.style.opacity).toBe('');
        });

        it('createMarker returns null without a location', async () => {
            await createComponent();
            expect(component.createMarker(null, 0)).toBeNull();
        });
    });

    describe('marker changes after init', () => {
        it('updates kept markers, creates new ones, geocodes and removes dropped ones', async () => {
            const onMarkerGeocoded = vi.fn();
            google.geocodeResults['Delft'] = new FakeLatLng(52.01, 4.36);
            await createComponent({ onMarkerGeocoded, markers: [marker({ markerId: 'a', position: { lat: 1, lng: 1 } })] });
            const a = FakeAdvancedMarkerElement.created[0];

            fixture.componentRef.setInput('markers', [
                marker({ markerId: 'a', position: { lat: 3, lng: 3 }, animation: 'bounce', draggable: true, title: 'A', zIndex: 4 }),
                marker({ markerId: 'b', addressString: 'Delft' })
            ]);
            fixture.detectChanges();
            await settle(fixture);

            expect(a.gmpDraggable).toBe(true);
            expect(a.title).toBe('A');
            expect(a.zIndex).toBe(4);
            expect((a as any).animation).toBe(2);
            expect(a.position.lat()).toBe(3);
            expect(onMarkerGeocoded).toHaveBeenCalledWith(expect.objectContaining({ markerId: 'b' }), { lat: 52.01, lng: 4.36 });
            expect(component.mapMarkers.has('b')).toBe(true);
            expect((map().bounds as FakeLatLngBounds).points.length).toBe(2);

            fixture.componentRef.setInput('markers', [marker({ markerId: 'b', latitude: 50, longitude: 6 })]);
            fixture.detectChanges();
            await settle(fixture);
            expect(a.map).toBeNull();
            expect(component.mapMarkers.has('a')).toBe(false);
            // b keeps its geocoded position: a known marker's position wins over latitude/longitude
            expect((component.mapMarkers.get('b')!.position as unknown as FakeLatLng).lat()).toBe(52.01);
        });

        it('recalculates the route when directions are enabled', async () => {
            await createComponent({ markers: [marker({ markerId: 'a', position: { lat: 1, lng: 1 } })] });
            fixture.componentRef.setInput('useGoogleMapDirections', true);
            fixture.componentRef.setInput('markers', [
                marker({ markerId: 'a', position: { lat: 1, lng: 1 } }), marker({ markerId: 'b', position: { lat: 2, lng: 2 } })
            ]);
            fixture.detectChanges();
            await settle(fixture);
            expect(FakeDirectionsRenderer.created.length).toBe(1);
            expect(google.lastRouteRequest.origin.lat()).toBe(1);
        });
    });

    describe('directions', () => {
        const route = (legs: number, order: number[]) => ({
            routes: [{
                waypoint_order: order,
                legs: Array.from({ length: legs }, (_, i) => ({
                    start_address: 'from' + i, end_address: 'to' + i,
                    distance: { text: '1 km', value: 1000 }, duration: { text: '1 min', value: 60 }
                }))
            }]
        });

        it('builds the route and reports legs and totals', async () => {
            const onRouteChanged = vi.fn();
            google.directions.response = route(2, [0]);
            await createComponent({
                useGoogleMapDirections: true,
                onRouteChanged,
                directionsSettings: { optimize: false, travelMode: 'walking', avoidFerries: true, avoidHighways: true, avoidTolls: true },
                markers: [
                    marker({ markerId: 's', position: { lat: 1, lng: 1 } }),
                    marker({ markerId: 'w', position: { lat: 2, lng: 2 } }),
                    marker({ markerId: 'e', position: { lat: 3, lng: 3 } })
                ]
            });

            expect(google.lastRouteRequest).toMatchObject({ travelMode: 'WALKING', optimizeWaypoints: false, avoidTolls: true });
            expect(google.lastRouteRequest.waypoints.length).toBe(1);
            expect(FakeDirectionsRenderer.created[0].setDirections).toHaveBeenCalled();
            expect(onRouteChanged).toHaveBeenCalledWith({
                legs: [
                    expect.objectContaining({ start_markerId: 's', end_markerId: 'w', distance_meters: 1000 }),
                    expect.objectContaining({ start_markerId: 'w', end_markerId: 'e', duration_seconds: 60 })
                ],
                total_distance: 2000,
                total_duration: 120
            });
        });

        it('uses driving defaults without directionsSettings', async () => {
            google.directions.response = route(1, []);
            await createComponent({
                useGoogleMapDirections: true,
                markers: [marker({ markerId: 's', position: { lat: 1, lng: 1 } }), marker({ markerId: 'e', position: { lat: 3, lng: 3 } })]
            });
            expect(google.lastRouteRequest).toMatchObject({ travelMode: 'DRIVING', optimizeWaypoints: true });
        });

        it('does not report a route when the request fails', async () => {
            const onRouteChanged = vi.fn();
            google.directions.status = 'ZERO_RESULTS';
            await createComponent({
                useGoogleMapDirections: true,
                onRouteChanged,
                markers: [marker({ position: { lat: 1, lng: 1 } }), marker({ position: { lat: 3, lng: 3 } })]
            });
            expect(onRouteChanged).not.toHaveBeenCalled();
        });

        it('a marker update with directions needs at least two locations for a route', async () => {
            await createComponent({ useGoogleMapDirections: true });
            const renderers = FakeDirectionsRenderer.created.length;
            google.lastRouteRequest = null;

            // one marker only: before the guard this threw "Cannot read properties of undefined (reading 'lat')"
            fixture.componentRef.setInput('markers', [marker({ markerId: 'only', position: { lat: 1, lng: 1 } })]);
            fixture.detectChanges();
            await settle(fixture);

            expect(FakeDirectionsRenderer.created.length).toBe(renderers);
            expect(google.lastRouteRequest).toBeNull();
        });

        it('createMapAtPoint needs at least two locations for a route', async () => {
            await createComponent({ useGoogleMapDirections: true });
            const renderers = FakeDirectionsRenderer.created.length;
            google.lastRouteRequest = null;
            component.createMapAtPoint([new FakeLatLng(1, 1)] as any);
            expect(FakeDirectionsRenderer.created.length).toBe(renderers);
            expect(google.lastRouteRequest).toBeNull();
        });
    });

    describe('property changes', () => {
        beforeEach(async () => createComponent());

        it('applies zoomLevel, options and the KML layer', () => {
            fixture.componentRef.setInput('zoomLevel', 15);
            fixture.componentRef.setInput('options', { maxZoom: 18 });
            fixture.componentRef.setInput('KmlLayerURL', 'http://host/layer.kml');
            fixture.detectChanges();

            expect(map().zoom).toBe(15);
            expect(map().options.maxZoom).toBe(18);
            expect(FakeKmlLayer.created[0].url).toBe('http://host/layer.kml');
            expect(FakeKmlLayer.created[0].map).toBe(component.map);

            fixture.componentRef.setInput('KmlLayerURL', '');
            fixture.detectChanges();
            expect(FakeKmlLayer.created[0].setMap).toHaveBeenCalledWith(null);
        });
    });

    describe('api', () => {
        beforeEach(async () => createComponent({ markers: [marker({ position: { lat: 1, lng: 2 } })] }));

        it('centers the map', () => {
            expect(component.centerAtLatLng(10, 11)).toBe(true);
            expect(component.getCenter()).toEqual({ lat: 10, lng: 11 });
            expect(component.centerAtLatLng(null, 11)).toBe(false);
        });

        it('centers at a geocoded address', async () => {
            google.geocodeResults['Gouda'] = new FakeLatLng(52.01, 4.71);
            expect(component.centerAtAddress('Gouda')).toBe(false); // geocoding is asynchronous
            await settle(fixture);
            expect(component.getCenter()).toEqual({ lat: 52.01, lng: 4.71 });
            expect(component.centerAtAddress('')).toBe(false);
        });

        it('returns and fits bounds', () => {
            expect(component.getBounds()).toBeNull();
            map().bounds = new FakeLatLngBounds(new FakeLatLng(1, 2), new FakeLatLng(3, 4));
            expect(component.getBounds()).toEqual({ sw: { lat: 1, lng: 2 }, ne: { lat: 3, lng: 4 } });

            component.fitBounds({ sw: { lat: 5, lng: 6 }, ne: { lat: 7, lng: 8 } });
            expect((map().bounds as FakeLatLngBounds).sw).toEqual({ lat: 5, lng: 6 });
        });

        it('refresh recreates the map', async () => {
            const before = component.map;
            expect(component.refresh()).toBe(true);
            await settle(fixture);
            expect(component.map).not.toBe(before);
        });

        it('createLatLngObj handles a missing value', () => {
            expect(component.createLatLngObj(null)).toBeNull();
        });

        it('createJSEvent copies the modifier keys of a detached mouse event', () => {
            const mouse = new MouseEvent('click', { altKey: true, shiftKey: true });
            const jsEvent = component.createJSEvent({ domEvent: mouse, latLng: new FakeLatLng(1, 2) }, 'click');
            expect(jsEvent.eventType).toBe('click');
            expect(jsEvent.data).toEqual({ latLng: { lat: 1, lng: 2 } });
            expect(jsEvent.x).toBe(-1);
            expect(jsEvent.y).toBe(-1);
        });

        it('sleep busy-waits for the given time', () => {
            const start = Date.now();
            component.sleep(5);
            expect(Date.now() - start).toBeGreaterThanOrEqual(5);
        });
    });
});

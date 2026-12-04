import { vi } from 'vitest';

// ---------------------------------------------------------------------------
// Minimal in-memory stand-in for the Google Maps JavaScript API.
// The real API is a remote script (maps.googleapis.com) that tests cannot load,
// so this fake implements just the surface SvyGMaps and @googlemaps/markerclusterer
// use. Every listener-capable object records its listeners so a test can fire
// map / marker events with fire(type, event).
// ---------------------------------------------------------------------------

class Listeners {
    private readonly listeners: Record<string, Array<(...args: any[]) => void>> = {};

    addListener(type: string, fn: (...args: any[]) => void) {
        (this.listeners[type] ??= []).push(fn);
        return { remove: () => undefined };
    }

    addEventListener(type: string, fn: (...args: any[]) => void) {
        this.addListener(type, fn);
    }

    fire(type: string, ...args: any[]) {
        (this.listeners[type] ?? []).forEach(fn => fn(...args));
    }

    hasListener(type: string) {
        return (this.listeners[type]?.length ?? 0) > 0;
    }
}

export class FakeLatLng {
    constructor(private readonly _lat: number, private readonly _lng: number) { }
    lat() { return this._lat; }
    lng() { return this._lng; }
}

export class FakeLatLngBounds {
    readonly points: FakeLatLng[] = [];
    constructor(public sw?: any, public ne?: any) { }
    extend(point: FakeLatLng) {
        this.points.push(point);
        return this;
    }
    getSouthWest() { return this.sw; }
    getNorthEast() { return this.ne; }
}

export class FakeMap extends Listeners {
    options: any;
    center: any;
    zoom: number;
    bounds: any = null;
    constructor(public element: HTMLElement, options: any) {
        super();
        this.options = { ...options };
        this.center = options.center;
        this.zoom = options.zoom;
    }
    setCenter(center: any) { this.center = center; }
    getCenter() { return this.center; }
    setZoom(zoom: number) { this.zoom = zoom; }
    getZoom() { return this.zoom; }
    fitBounds(bounds: any) { this.bounds = bounds; }
    getBounds() { return this.bounds; }
    setOptions(options: any) { Object.assign(this.options, options); }
}

export class FakeAdvancedMarkerElement extends Listeners {
    static created: FakeAdvancedMarkerElement[] = [];
    element = document.createElement('div');
    position: any;
    map: any;
    title?: string;
    gmpDraggable?: boolean;
    zIndex?: number;
    constructor(options: any) {
        super();
        Object.assign(this, options);
        FakeAdvancedMarkerElement.created.push(this);
    }
}

export class FakeInfoWindow {
    static created: FakeInfoWindow[] = [];
    content: string;
    open = vi.fn();
    constructor(options: any) {
        this.content = options.content;
        FakeInfoWindow.created.push(this);
    }
}

export class FakeCircle {
    static created: FakeCircle[] = [];
    center: any;
    radius = 0;
    fillColor = '';
    constructor(options: any) {
        Object.assign(this, options);
        FakeCircle.created.push(this);
    }
    setCenter(center: any) { this.center = center; }
}

export class FakeKmlLayer {
    static created: FakeKmlLayer[] = [];
    url: string;
    map: any;
    setMap = vi.fn((map: any) => { this.map = map; });
    constructor(options: any) {
        this.url = options.url;
        this.map = options.map;
        FakeKmlLayer.created.push(this);
    }
}

export class FakeDirectionsRenderer {
    static created: FakeDirectionsRenderer[] = [];
    setMap = vi.fn();
    setDirections = vi.fn();
    constructor() {
        FakeDirectionsRenderer.created.push(this);
    }
}

export interface FakeGoogle {
    maps: any;
    /** address -> resolved location, or a GeocoderStatus string to answer with */
    geocodeResults: Record<string, FakeLatLng | string | Array<FakeLatLng | string>>;
    directions: { response: any; status: string };
    lastRouteRequest: any;
}

// markerclusterer copies google.maps.OverlayView members with a for..in over its
// prototype, so the methods must be enumerable: plain prototype functions, not a class.
function FakeOverlayView(this: any) { /* empty */ }
FakeOverlayView.prototype.setMap = function (this: any, map: any) { this._map = map; };
FakeOverlayView.prototype.getMap = function (this: any) { return this._map; };

export function installGoogleMapsMock(): FakeGoogle {
    FakeAdvancedMarkerElement.created = [];
    FakeInfoWindow.created = [];
    FakeCircle.created = [];
    FakeKmlLayer.created = [];
    FakeDirectionsRenderer.created = [];

    const fake: FakeGoogle = {
        maps: null,
        geocodeResults: {},
        directions: { response: null, status: 'OK' },
        lastRouteRequest: null
    };

    class FakeGeocoder {
        geocode(request: { address: string }, callback: (results: any, status: string) => void) {
            let answer = fake.geocodeResults[request.address];
            // a list of answers is consumed one per call (e.g. first OVER_QUERY_LIMIT, then a location)
            if (Array.isArray(answer)) answer = answer.length > 1 ? answer.shift()! : answer[0];
            if (answer instanceof FakeLatLng) {
                callback([{ geometry: { location: answer } }], 'OK');
            } else {
                callback(null, answer ?? 'ZERO_RESULTS');
            }
        }
    }

    class FakeDirectionsService {
        route(request: any, callback: (response: any, status: string) => void) {
            fake.lastRouteRequest = request;
            callback(fake.directions.response, fake.directions.status);
        }
    }

    fake.maps = {
        Map: FakeMap,
        LatLng: FakeLatLng,
        LatLngBounds: FakeLatLngBounds,
        Geocoder: FakeGeocoder,
        GeocoderStatus: { OK: 'OK', OVER_QUERY_LIMIT: 'OVER_QUERY_LIMIT', ZERO_RESULTS: 'ZERO_RESULTS' },
        DirectionsService: FakeDirectionsService,
        DirectionsRenderer: FakeDirectionsRenderer,
        TravelMode: { DRIVING: 'DRIVING', WALKING: 'WALKING', BICYCLING: 'BICYCLING', TRANSIT: 'TRANSIT' },
        MapTypeId: { ROADMAP: 'roadmap', SATELLITE: 'satellite', HYBRID: 'hybrid', TERRAIN: 'terrain' },
        Animation: { DROP: 1, BOUNCE: 2 },
        InfoWindow: FakeInfoWindow,
        Circle: FakeCircle,
        KmlLayer: FakeKmlLayer,
        OverlayView: FakeOverlayView,
        Point: class { constructor(public x: number, public y: number) { } },
        Size: class { constructor(public width: number, public height: number) { } },
        event: { trigger: vi.fn(), removeListener: vi.fn() },
        importLibrary: vi.fn(async () => ({ AdvancedMarkerElement: FakeAdvancedMarkerElement })),
        marker: { AdvancedMarkerElement: FakeAdvancedMarkerElement }
    };

    (globalThis as any).google = fake;
    (window as any).google = fake;
    return fake;
}

export function uninstallGoogleMapsMock() {
    delete (globalThis as any).google;
    delete (window as any).google;
}

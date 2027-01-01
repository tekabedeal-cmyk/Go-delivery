import { BadGatewayException, Inject, Injectable, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

export interface RoutePoint {
  lat: number;
  lng: number;
}

export interface RoutePreview {
  distanceMeters: number;
  durationSeconds: number;
  encodedPolyline: string;
}

type GoogleRoutesResponse = {
  routes?: Array<{
    distanceMeters?: number;
    duration?: string;
    polyline?: { encodedPolyline?: string };
  }>;
};

/** Server-side Google Routes adapter. The mobile client never receives its API key. */
@Injectable()
export class RoutesService {
  constructor(@Inject(ConfigService) private readonly config: ConfigService) {}

  async preview(origin: RoutePoint, destination: RoutePoint): Promise<RoutePreview> {
    const apiKey = this.config.get<string>("GOOGLE_ROUTES_API_KEY");
    if (!apiKey) {
      throw new ServiceUnavailableException({
        code: "ROUTES_NOT_CONFIGURED",
        message: "Live route previews are not configured yet",
      });
    }

    let response: Response;
    try {
      response = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Goog-Api-Key": apiKey,
          // Basic Routes fields only: no traffic or toll lookup charges.
          "X-Goog-FieldMask": "routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline",
        },
        body: JSON.stringify({
          origin: { location: { latLng: { latitude: origin.lat, longitude: origin.lng } } },
          destination: { location: { latLng: { latitude: destination.lat, longitude: destination.lng } } },
          travelMode: "DRIVE",
          routingPreference: "TRAFFIC_UNAWARE",
        }),
      });
    } catch {
      throw new BadGatewayException({ code: "ROUTES_UNAVAILABLE", message: "Live route calculation is temporarily unavailable" });
    }

    if (!response.ok) {
      throw new BadGatewayException({ code: "ROUTES_UNAVAILABLE", message: "Live route calculation is temporarily unavailable" });
    }

    const body = (await response.json()) as GoogleRoutesResponse;
    const route = body.routes?.[0];
    const durationSeconds = parseDurationSeconds(route?.duration);
    if (!route || !Number.isFinite(route.distanceMeters) || route.distanceMeters === undefined || durationSeconds === null || !route.polyline?.encodedPolyline) {
      throw new BadGatewayException({ code: "ROUTES_UNAVAILABLE", message: "Live route calculation returned an incomplete route" });
    }

    return { distanceMeters: route.distanceMeters, durationSeconds, encodedPolyline: route.polyline.encodedPolyline };
  }
}

function parseDurationSeconds(value: string | undefined): number | null {
  if (!value) return null;
  const match = /^(\d+(?:\.\d+)?)s$/.exec(value);
  if (!match) return null;
  const seconds = Number(match[1]);
  return Number.isFinite(seconds) && seconds >= 0 ? Math.round(seconds) : null;
}

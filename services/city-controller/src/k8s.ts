// ─── Kubernetes Client Setup ───
//
// Initializes the K8s client from the default kubeconfig (works with
// in-cluster service account tokens AND local dev via OrbStack/K3s).

import * as k8s from "@kubernetes/client-node";
import { CONFIG } from "./config.js";
import { log } from "./logger.js";

const kc = new k8s.KubeConfig();
kc.loadFromDefault();

export const k8sApi = kc.makeApiClient(k8s.CoreV1Api);
export const k8sAppsApi = kc.makeApiClient(k8s.AppsV1Api);
export const k8sCustomApi = kc.makeApiClient(k8s.CustomObjectsApi);

/**
 * Ensure a namespace exists, creating it if necessary.
 * Idempotent -- safe to call on every startup.
 */
export async function ensureNamespace(name: string): Promise<void> {
  try {
    await k8sApi.readNamespace({ name });
    log.info(`Namespace ${name} already exists`);
  } catch (err: unknown) {
    const status = (err as { response?: { statusCode?: number } })?.response?.statusCode;
    if (status === 404) {
      log.info(`Creating namespace ${name}`);
      await k8sApi.createNamespace({
        body: {
          metadata: {
            name,
            labels: {
              "app.kubernetes.io/managed-by": "city-controller",
              "nullcity.io/zone": "true",
            },
          },
        },
      });
      log.info(`Namespace ${name} created`);
    } else {
      throw err;
    }
  }
}

/**
 * Ensure all required city namespaces exist.
 */
export async function ensureNamespaces(): Promise<void> {
  const namespaces = [
    CONFIG.NAMESPACE_HOUSING,
    CONFIG.NAMESPACE_COMMONS,
    CONFIG.NAMESPACE_CORE,
  ];
  for (const ns of namespaces) {
    await ensureNamespace(ns);
  }
}

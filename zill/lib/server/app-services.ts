/**
 * Server entry to the application services: installs the server dataset source (files under
 * `data/`) and the server ZILL Control backend, then re-exports the platform-neutral services.
 */
import '@/services/datasets/registry';
import './control-store';

export * from '@/lib/core/services';

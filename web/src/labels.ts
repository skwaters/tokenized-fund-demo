// Names for the addresses the demo knows: the five contracts and the eight wallets.
// Everything here is fictional. "Example Bank" and "Example Asset Manager" are not real firms.

import { deployment } from './config';

const names = new Map<string, string>();

if (deployment) {
  const add = (address: string, name: string) => names.set(address.toLowerCase(), name);
  add(deployment.identityRegistry, 'Identity registry');
  add(deployment.complianceRules, 'Compliance rules');
  add(deployment.fundShareToken, 'Share token');
  add(deployment.testUSD, 'Test USD');
  add(deployment.subscriptionDesk, 'Subscription desk');
  add(deployment.wallets.issuer, 'Issuer');
  add(deployment.wallets.complianceOfficer, 'Compliance officer');
  add(deployment.wallets.transferAgent, 'Transfer agent');
  add(deployment.wallets.fundAdmin, 'Fund administrator');
  add(deployment.wallets.exampleBank, 'Example Bank');
  add(deployment.wallets.exampleAssetManager, 'Example Asset Manager');
  add(deployment.wallets.exampleAssetManagerNewWallet, 'Example Asset Manager (new wallet)');
  add(deployment.wallets.unapprovedWallet, 'Unapproved wallet');
}
names.set('0x0000000000000000000000000000000000000000', 'Zero address');

/** The demo's name for an address, or an empty string. */
export function labelOf(address: string): string {
  return names.get(address.toLowerCase()) ?? '';
}

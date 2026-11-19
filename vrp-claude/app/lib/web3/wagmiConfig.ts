'use client';

import { connectorsForWallets } from '@rainbow-me/rainbowkit';
import {
  metaMaskWallet,
  rabbyWallet,
  walletConnectWallet,
  rainbowWallet,
  injectedWallet,
} from '@rainbow-me/rainbowkit/wallets';
import { createConfig, http } from 'wagmi';
import { arbitrum, mainnet, base, optimism, polygon } from 'wagmi/chains';

const projectId = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID || '04344c530e42e687230466fb52a97a61';

const connectors = connectorsForWallets(
  [
    {
      groupName: 'Rekomendasi',
      wallets: [
        metaMaskWallet,
        rabbyWallet,
        walletConnectWallet,
      ],
    },
    {
      groupName: 'Lainnya',
      wallets: [
        rainbowWallet,
        injectedWallet,
      ],
    },
  ],
  {
    appName: 'Hydra Hyperliquid Copy Trade',
    projectId,
  }
);

export const wagmiConfig = createConfig({
  connectors,
  chains: [arbitrum, mainnet, base, optimism, polygon],
  transports: {
    [arbitrum.id]: http(),
    [mainnet.id]: http(),
    [base.id]: http(),
    [optimism.id]: http(),
    [polygon.id]: http(),
  },
  ssr: true,
});

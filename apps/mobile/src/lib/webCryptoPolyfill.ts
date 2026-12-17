import * as ExpoCrypto from "expo-crypto";
import { installWebCryptoPolyfill } from "./webCryptoPolyfill.logic";

installWebCryptoPolyfill(globalThis, ExpoCrypto);

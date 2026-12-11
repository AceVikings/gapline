// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Script, console} from "forge-std/Script.sol";
import {TestUSDC} from "../src/TestUSDC.sol";
import {GapOracle} from "../src/GapOracle.sol";
import {Gapline} from "../src/Gapline.sol";
import {ShadowPrice} from "../src/ShadowPrice.sol";

contract Deploy is Script {
    function run() external {
        uint256 pk = vm.envUint("DEPLOYER_KEY");
        address pyth = vm.envOr("PYTH", address(0));
        address keeper = vm.envAddress("KEEPER");
        uint256 utilityCap = vm.envOr("UTILITY_CAPITAL", uint256(400_000e6));
        uint256 eventFirstLoss = vm.envOr("EVENT_FIRST_LOSS", uint256(200_000e6));
        vm.startBroadcast(pk);
        TestUSDC usdc = new TestUSDC();
        GapOracle oracle = new GapOracle(address(usdc), pyth, 1_000e6, 500e6);
        Gapline g = new Gapline(address(usdc), address(oracle));
        ShadowPrice sp = new ShadowPrice(address(g));

        string[7] memory tick = ["AAPL", "MSFT", "NVDA", "TSLA", "AMZN", "GOOGL", "META"];
        bytes32[7] memory feed = [
            bytes32(0x49f6b65cb1de6b10eaf75e7c03ca029c306d0357e91b5311b175084a5ad55688),
            0xd0ca23c1cc005e004ccf1db5bf76aeb6a49218f43dac3d4b275e92de12ded4d1,
            0xb1073854ed24cbc755dc527418f52b7d271f6cc967bbf8d8129112b18860a593,
            0x16dad506d7db8da01c87581c87ca897a012a153557d4d578c3b9c9e1bc0632f1,
            0xb5d0e0fa58a1f8b81498ae670ce93c872d14434b72c364885d4fa1b257cbb07a,
            0x5a48c03e9b9cb337801073ed9d166817473697efff0d138874e0f6a33d6d5aa6,
            0x78a3e3b8e676a8f73c439f5d749737034b139bbbe899ba5775216fba596607fe
        ];
        oracle.setQuorum(vm.envOr("QUORUM", uint256(3))); // spec default 3; testnet demo may run with 2
        for (uint256 i; i < 7; i++) oracle.setPythFeed(keccak256(bytes(tick[i])), feed[i]);

        g.setKeeper(keeper);
        usdc.mint(vm.addr(pk), utilityCap * 2 + eventFirstLoss);
        usdc.approve(address(g), type(uint256).max);
        g.depositFirstLoss(0, utilityCap / 2);
        g.depositLP(0, utilityCap / 2);
        g.depositFirstLoss(1, eventFirstLoss);
        if (vm.envOr("GUARD_LIVE", false)) g.setGuardLive(true);
        if (vm.envOr("EVENT_LP_OPEN", false)) g.setLpOpen(1, true);
        vm.stopBroadcast();

        string memory o = "d";
        vm.serializeAddress(o, "usdc", address(usdc));
        vm.serializeAddress(o, "oracle", address(oracle));
        vm.serializeAddress(o, "gapline", address(g));
        vm.serializeAddress(o, "shadow", address(sp));
        vm.serializeAddress(o, "pyth", pyth);
        vm.serializeAddress(o, "keeper", keeper);
        vm.serializeUint(o, "deployBlock", block.number);
        string memory out = vm.serializeUint(o, "chainId", block.chainid);
        vm.writeJson(out, string.concat("../shared/deployment.", vm.toString(block.chainid), ".json"));
    }
}

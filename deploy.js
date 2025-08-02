// scripts/deploy.js

// CHANGE 1: Import everything we need from hardhat directly.
// We get 'ethers' for contract interaction, 'run' for tasks (like verify), and 'network' for info.
const { ethers, run, network } = require("hardhat");
const fs = require("fs"); // Node.js file system module to save deployment info

async function main() {
  console.log("🚀 Starting Enterprise Rights Manager Deployment...\n");

  // ===================================
  // 1. GET DEPLOYMENT ACCOUNT
  // ===================================
  const [deployer] = await ethers.getSigners();
  console.log("📝 Deploying contracts with account:", deployer.address);
  
  // CHANGE 2: ethers.formatEther is the modern syntax for ethers.utils.formatEther
  const balance = await deployer.provider.getBalance(deployer.address);
  console.log("💰 Account balance:", ethers.formatEther(balance), "ETH\n");

  // ===================================
  // 2. DEPLOYMENT CONFIGURATION
  // ===================================
  const PLATFORM_FEE_RECIPIENT = deployer.address;
  // CHANGE 3: Use the 'network' object we imported
  const NETWORK_NAME = network.name;
  
  console.log("🌐 Deploying to network:", NETWORK_NAME);
  console.log("💼 Platform fee recipient:", PLATFORM_FEE_RECIPIENT, "\n");

  // ===================================
  // 3. DEPLOY MOCK ERC721 (for testing)
  // ===================================
  console.log("📦 Deploying MockERC721...");
  const MockERC721 = await ethers.getContractFactory("MockERC721");
  const mockNFT = await MockERC721.deploy("Test NFT Collection", "TNFT");
  // CHANGE 4: Use waitForDeployment() - it's the modern, recommended way
  await mockNFT.waitForDeployment(); 

  const mockNFTAddress = await mockNFT.getAddress();
  console.log("✅ MockERC721 deployed to:", mockNFTAddress);
  console.log("📋 Transaction hash:", mockNFT.deploymentTransaction().hash, "\n");

  // ===================================
  // 4. DEPLOY MAIN CONTRACT
  // ===================================
  console.log("📦 Deploying EnterpriseRightsManager...");
  const EnterpriseRightsManager = await ethers.getContractFactory("EnterpriseRightsManager");
  const rightsManager = await EnterpriseRightsManager.deploy(PLATFORM_FEE_RECIPIENT);
  await rightsManager.waitForDeployment(); // Use modern method

  const rightsManagerAddress = await rightsManager.getAddress();
  console.log("✅ EnterpriseRightsManager deployed to:", rightsManagerAddress);
  console.log("📋 Transaction hash:", rightsManager.deploymentTransaction().hash, "\n");

  // ... (Sections 5, 6, 7 are perfect as they are) ...
  console.log("🔍 Verifying deployment values...");
  const platformFeeRecipient = await rightsManager.platformFeeRecipient();
  console.log("✅ Platform fee recipient from contract:", platformFeeRecipient);
  
  console.log("🔐 Setting up initial roles...");
  const EMERGENCY_ROLE = await rightsManager.EMERGENCY_ROLE();
  await rightsManager.grantRole(EMERGENCY_ROLE, deployer.address);
  console.log("✅ Emergency role granted to:", deployer.address, "\n");
  
  if (NETWORK_NAME === "localhost" || NETWORK_NAME === "hardhat") {
    console.log("🎨 Minting test NFT...");
    await mockNFT.mint(deployer.address, 1);
    console.log("✅ Test NFT #1 minted to:", deployer.address, "\n");
  }


  // ===================================
  // 8. CONTRACT VERIFICATION (for public networks)
  // ===================================
  if (NETWORK_NAME !== "localhost" && NETWORK_NAME !== "hardhat" && process.env.ETHERSCAN_API_KEY) {
    console.log("📋 Waiting for block confirmations before verification...");
    await rightsManager.deploymentTransaction().wait(6);
    
    console.log("🔍 Verifying EnterpriseRightsManager on Etherscan...");
    // CHANGE 5: Use the 'run' command to trigger verification
    await run("verify:verify", {
      address: rightsManagerAddress,
      constructorArguments: [PLATFORM_FEE_RECIPIENT],
    });
    
    console.log("🔍 Verifying MockERC721 on Etherscan...");
    await run("verify:verify", {
      address: mockNFTAddress,
      constructorArguments: ["Test NFT Collection", "TNFT"],
    });
  }

  // ... (Section 9 is great) ...
  console.log("🎉 DEPLOYMENT COMPLETE!");

  // ===================================
  // 10. SAVE DEPLOYMENT INFO
  // ===================================
  const deploymentInfo = { /* ... your object is great ... */ };
  
  // PROFESSIONAL POLISH: Save this info to a file for other scripts or your frontend to use
  fs.writeFileSync(
    `./deployments/${NETWORK_NAME}-deployment.json`,
    JSON.stringify(deploymentInfo, null, 2)
  );
  console.log(`\n💾 Deployment info saved to: ./deployments/${NETWORK_NAME}-deployment.json`);
}

// ... (Error handling is perfect) ...
main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("❌ Deployment failed:");
    console.error(error);
    process.exit(1);
  });
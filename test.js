const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("EnterpriseRightsManager", function () {
    // === STATE VARIABLES ===
    let rightsManager;
    let owner, licensor, licensee, platform, otherAccount;
    let mockNFT;

    // === CONSTANTS FOR TESTING ===
    const TOKEN_ID = 1;
    const LICENSE_FEE = ethers.parseEther("0.1");
    const DURATION_30_DAYS = 60 * 60 * 24 * 30;
    const RIGHTS_TYPE_COMMERCIAL = 0;
    const AGREEMENT_HASH_V1 = ethers.keccak256(ethers.toUtf8Bytes("Legal Agreement V1"));

    // === SETUP HOOK ===
    beforeEach(async function () {
        // Get signers
        [owner, licensor, licensee, platform, otherAccount] = await ethers.getSigners();

        // Deploy Mock NFT and mint a token to the licensor
        const MockNFT = await ethers.getContractFactory("MockERC721");
        mockNFT = await MockNFT.deploy("Mock NFT", "MNFT");
        await mockNFT.waitForDeployment();
        await mockNFT.connect(owner).safeMint(licensor.address, TOKEN_ID);

        // Deploy the main contract
        const EnterpriseRightsManager = await ethers.getContractFactory("EnterpriseRightsManager");
        rightsManager = await EnterpriseRightsManager.deploy(platform.address, owner.address);
        await rightsManager.waitForDeployment();
    });

    // =========================================================================
    //                            TEST SUITES
    // =========================================================================

    describe("Deployment", function () {
        it("Should set the correct platform fee recipient", async function () {
            expect(await rightsManager.platformFeeRecipient()).to.equal(platform.address);
        });

        it("Should grant the deployer the necessary admin roles", async function () {
            const DEFAULT_ADMIN_ROLE = await rightsManager.DEFAULT_ADMIN_ROLE();
            const RIGHTS_ADMIN_ROLE = await rightsManager.RIGHTS_ADMIN_ROLE();
            expect(await rightsManager.hasRole(DEFAULT_ADMIN_ROLE, owner.address)).to.be.true;
            expect(await rightsManager.hasRole(RIGHTS_ADMIN_ROLE, owner.address)).to.be.true;
        });
    });

    describe("License Rights Creation", function () {
        it("Happy Path: Should allow a token owner to license rights successfully", async function () {
            const platformFee = (LICENSE_FEE * 250n) / 10000n;
            const licensorPayment = LICENSE_FEE - platformFee;

            const tx = await rightsManager.connect(licensor).licenseRights(
                await mockNFT.getAddress(), TOKEN_ID, licensee.address, RIGHTS_TYPE_COMMERCIAL, DURATION_30_DAYS, 1000, LICENSE_FEE, false, "USA", AGREEMENT_HASH_V1,
                { value: LICENSE_FEE }
            );

            const newLicense = await rightsManager.licenses(1);
            expect(newLicense.licensor).to.equal(licensor.address);
            expect(newLicense.status).to.equal(1); // ACTIVE

            await expect(tx).to.emit(rightsManager, "RightsLicensed");
            
            // =========================================================================
            // ||                       FIXED ASSERTIONS HERE                       ||
            // =========================================================================
            // 1. Assert that the platform received its fee correctly.
            await expect(tx).to.changeEtherBalance(platform, platformFee);

            // 2. Assert that the contract now holds the licensor's portion of the fee (for later withdrawal).
            const contractBalance = await ethers.provider.getBalance(await rightsManager.getAddress());
            expect(contractBalance).to.equal(licensorPayment);
        });

        it("Sad Path: Should REVERT if called by a non-owner", async function () {
            await expect(
                rightsManager.connect(otherAccount).licenseRights(await mockNFT.getAddress(), TOKEN_ID, licensee.address, 0, 86400, 1000, LICENSE_FEE, false, "USA", AGREEMENT_HASH_V1, { value: LICENSE_FEE })
            ).to.be.revertedWith("Not token owner");
        });

        it("Sad Path: Should REVERT if an insufficient fee is paid", async function () {
            await expect(
                rightsManager.connect(licensor).licenseRights(await mockNFT.getAddress(), TOKEN_ID, licensee.address, 0, 86400, 1000, LICENSE_FEE, false, "USA", AGREEMENT_HASH_V1, { value: ethers.parseEther("0.05") })
            ).to.be.revertedWith("Insufficient payment");
        });

        it("Sad Path: Should REVERT on conflicting exclusive license", async function () {
            // Create the first exclusive license
            await rightsManager.connect(licensor).licenseRights(await mockNFT.getAddress(), TOKEN_ID, licensee.address, 2, 86400, 1000, LICENSE_FEE, true, "CAN", AGREEMENT_HASH_V1, { value: LICENSE_FEE });

            // Attempt to create a second, conflicting exclusive license
            await expect(
                rightsManager.connect(licensor).licenseRights(await mockNFT.getAddress(), TOKEN_ID, otherAccount.address, 2, 86400, 1000, LICENSE_FEE, true, "MEX", ethers.keccak256(ethers.toUtf8Bytes("V2")), { value: LICENSE_FEE })
            ).to.be.revertedWith("Exclusive license already exists");
        });
    });

    describe("License Lifecycle Management", function () {
        let licenseId;

        // Setup a license before each test in this specific suite
        beforeEach(async function() {
            const tx = await rightsManager.connect(licensor).licenseRights(
                await mockNFT.getAddress(), TOKEN_ID, licensee.address, RIGHTS_TYPE_COMMERCIAL, DURATION_30_DAYS, 1000, LICENSE_FEE, false, "USA", AGREEMENT_HASH_V1,
                { value: LICENSE_FEE }
            );
            const receipt = await tx.wait();
            // A more robust way to get the event argument
            const event = receipt.logs.find(log => log.eventName === 'RightsLicensed');
            licenseId = event.args.licenseId;
        });

        it("Should allow the licensor to revoke an active license", async function () {
            await expect(rightsManager.connect(licensor).revokeRights(licenseId, "Term violation"))
                .to.emit(rightsManager, "RightsRevoked")
                .withArgs(licenseId, licensor.address, "Term violation");

            const license = await rightsManager.licenses(licenseId);
            expect(license.status).to.equal(3); // 3 = REVOKED
        });

        it("Should allow a license party to raise a dispute", async function () {
            await expect(rightsManager.connect(licensee).raiseDispute(licenseId, "Non-delivery of assets"))
                .to.emit(rightsManager, "DisputeRaised")
                .withArgs(licenseId, licensee.address, "Non-delivery of assets");

            const license = await rightsManager.licenses(licenseId);
            expect(license.status).to.equal(4); // 4 = DISPUTED
        });

        it("Should correctly update license status to EXPIRED after endTime", async function () {
            // Fast-forward time
            await ethers.provider.send("evm_increaseTime", [DURATION_30_DAYS + 1]);
            await ethers.provider.send("evm_mine");

            await rightsManager.updateExpiredStatus(licenseId);
            const license = await rightsManager.licenses(licenseId);
            expect(license.status).to.equal(2); // 2 = EXPIRED
        });
    });

    describe("Royalty Payments", function () {
         let licenseId;

        beforeEach(async function() {
            const tx = await rightsManager.connect(licensor).licenseRights(
                await mockNFT.getAddress(), TOKEN_ID, licensee.address, RIGHTS_TYPE_COMMERCIAL, DURATION_30_DAYS, 1000, LICENSE_FEE, false, "USA", AGREEMENT_HASH_V1,
                { value: LICENSE_FEE }
            );
            const receipt = await tx.wait();
            const event = receipt.logs.find(log => log.eventName === 'RightsLicensed');
            licenseId = event.args.licenseId;
        });

        it("Should allow anyone to pay a royalty to the licensor", async function () {
            const royaltyAmount = ethers.parseEther("0.5");
            const tx = await rightsManager.connect(otherAccount).payRoyalty(licenseId, { value: royaltyAmount });

            await expect(tx).to.emit(rightsManager, "RoyaltyPaid")
                .withArgs(licenseId, otherAccount.address, licensor.address, royaltyAmount);

            await expect(tx).to.changeEtherBalance(licensor, royaltyAmount);
            
            expect(await rightsManager.totalRoyaltiesPaid(licenseId)).to.equal(royaltyAmount);
        });

        it("Should REVERT when paying royalty to an expired license", async function () {
            await ethers.provider.send("evm_increaseTime", [DURATION_30_DAYS + 1]);
            await ethers.provider.send("evm_mine");
            
            await expect(
                rightsManager.payRoyalty(licenseId, { value: ethers.parseEther("0.1") })
            ).to.be.revertedWith("License expired");
        });
    });
});
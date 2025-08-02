// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import "@openzeppelin/contracts/access/AccessControl.sol";
import "@openzeppelin/contracts/security/ReentrancyGuard.sol";
import "@openzeppelin/contracts/security/Pausable.sol";

/**
 * @title EnterpriseRightsManager
 * @dev Enterprise-grade NFT intellectual property rights management
 * @notice Handles complex licensing, royalties, and IP enforcement for institutional clients
 */
contract EnterpriseRightsManager is AccessControl, ReentrancyGuard, Pausable {
    // Role definitions for enterprise access control
    bytes32 public constant RIGHTS_ADMIN_ROLE = keccak256("RIGHTS_ADMIN_ROLE");
    bytes32 public constant COMPLIANCE_OFFICER_ROLE = keccak256("COMPLIANCE_OFFICER_ROLE");
    bytes32 public constant AUDITOR_ROLE = keccak256("AUDITOR_ROLE");
    bytes32 public constant EMERGENCY_ROLE = keccak256("EMERGENCY_ROLE");

    // License counter
    uint256 private _licenseIdCounter;

    // Maximum royalty percentage (50%)
    uint256 public constant MAX_ROYALTY_BASIS_POINTS = 5000;
    
    // Platform fee (2.5%)
    uint256 public platformFeeBasisPoints = 250;
    address payable public immutable platformFeeRecipient;

    // Import enums and structs from interface
    enum RightsType {
        COMMERCIAL,
        REPRODUCTION,
        DISTRIBUTION,
        MODIFICATION,
        PERFORMANCE,
        BROADCAST,
        MERCHANDISING,
        EXCLUSIVE
    }

    enum LicenseStatus {
        ACTIVE,
        EXPIRED,
        REVOKED,
        DISPUTED
    }

    struct RightsLicense {
        uint256 licenseId;
        address nftContract;
        uint256 tokenId;
        address licensor;
        address licensee;
        RightsType rightsType;
        uint256 startTime;
        uint256 endTime;
        uint256 royaltyBasisPoints;
        uint256 licenseFee;
        bool isExclusive;
        LicenseStatus status;
        string jurisdiction;
        bytes32 agreementHash;
    }

    struct RoyaltyInfo {
        address recipient;
        uint256 amount;
        uint256 timestamp;
        uint256 licenseId;
    }

    // Storage mappings
    mapping(uint256 => RightsLicense) public licenses;
    mapping(address => mapping(uint256 => uint256[])) public tokenToLicenses;
    mapping(address => uint256[]) public holderToLicenses;
    mapping(uint256 => uint256) public totalRoyaltiesPaid;
    mapping(uint256 => RoyaltyInfo[]) public royaltyHistory;
    
    // Security mappings
    mapping(address => bool) public blacklistedAddresses;
    mapping(bytes32 => bool) public usedAgreementHashes;

    // Events
    event RightsLicensed(
        uint256 indexed licenseId,
        address indexed licensor,
        address indexed licensee,
        address nftContract,
        uint256 tokenId,
        RightsType rightsType,
        uint256 licenseFee
    );

    event RightsRevoked(
        uint256 indexed licenseId,
        address indexed revoker,
        string reason
    );

    event RoyaltyPaid(
        uint256 indexed licenseId,
        address indexed payer,
        address indexed recipient,
        uint256 amount
    );

    event DisputeRaised(
        uint256 indexed licenseId,
        address indexed disputer,
        string reason
    );

    event LicenseExpired(
        uint256 indexed licenseId,
        uint256 timestamp
    );

    event PlatformFeeUpdated(uint256 newFeeBasisPoints);
    event AddressBlacklisted(address indexed account, bool status);

    // Modifiers
    modifier onlyTokenOwner(address nftContract, uint256 tokenId) {
        require(
            IERC721(nftContract).ownerOf(tokenId) == msg.sender,
            "Not token owner"
        );
        _;
    }

    modifier onlyLicenseParty(uint256 licenseId) {
        RightsLicense memory license = licenses[licenseId];
        require(
            msg.sender == license.licensor || msg.sender == license.licensee,
            "Not license party"
        );
        _;
    }

    modifier validLicense(uint256 licenseId) {
        require(licenses[licenseId].licenseId != 0, "License does not exist");
        _;
    }

    modifier notBlacklisted(address account) {
        require(!blacklistedAddresses[account], "Address is blacklisted");
        _;
    }

    constructor(address _platformFeeRecipient) {
        require(_platformFeeRecipient != address(0), "Invalid fee recipient");
        
        platformFeeRecipient = payable(_platformFeeRecipient);
        
        // Grant roles to deployer
        _grantRole(DEFAULT_ADMIN_ROLE, msg.sender);
        _grantRole(RIGHTS_ADMIN_ROLE, msg.sender);
        _grantRole(COMPLIANCE_OFFICER_ROLE, msg.sender);
    }

    /**
     * @dev License rights for an NFT
     */
    function licenseRights(
        address nftContract,
        uint256 tokenId,
        address licensee,
        RightsType rightsType,
        uint256 duration,
        uint256 royaltyBasisPoints,
        uint256 licenseFee,
        bool isExclusive,
        string calldata jurisdiction,
        bytes32 agreementHash
    ) 
        external 
        payable 
        nonReentrant 
        whenNotPaused 
        onlyTokenOwner(nftContract, tokenId)
        notBlacklisted(msg.sender)
        notBlacklisted(licensee)
        returns (uint256 licenseId) 
    {
        require(licensee != address(0), "Invalid licensee");
        require(licensee != msg.sender, "Cannot license to self");
        require(royaltyBasisPoints <= MAX_ROYALTY_BASIS_POINTS, "Royalty too high");
        require(msg.value >= licenseFee, "Insufficient payment");
        require(duration > 0, "Invalid duration");
        require(agreementHash != bytes32(0), "Invalid agreement hash");
        require(!usedAgreementHashes[agreementHash], "Agreement hash already used");

        // Check for exclusive license conflicts
        if (isExclusive) {
            uint256[] memory existingLicenses = tokenToLicenses[nftContract][tokenId];
            for (uint256 i = 0; i < existingLicenses.length; i++) {
                RightsLicense storage existing = licenses[existingLicenses[i]];
                // slither-disable-next-line timestamp,dangerous-strict-equalities
                if (existing.status == LicenseStatus.ACTIVE &&
                    existing.rightsType == rightsType &&
                    existing.endTime >= block.timestamp &&
                    existing.isExclusive) {
                    revert("Exclusive license already exists");
                }
            }
        }

        unchecked {
            ++_licenseIdCounter;
        }
        licenseId = _licenseIdCounter;
        
        // Store license
        licenses[licenseId] = RightsLicense({
            licenseId: licenseId,
            nftContract: nftContract,
            tokenId: tokenId,
            licensor: msg.sender,
            licensee: licensee,
            rightsType: rightsType,
            startTime: block.timestamp,
            endTime: block.timestamp + duration,
            royaltyBasisPoints: royaltyBasisPoints,
            licenseFee: licenseFee,
            isExclusive: isExclusive,
            status: LicenseStatus.ACTIVE,
            jurisdiction: jurisdiction,
            agreementHash: agreementHash
        });

        // Update mappings
        tokenToLicenses[nftContract][tokenId].push(licenseId);
        holderToLicenses[licensee].push(licenseId);
        usedAgreementHashes[agreementHash] = true;

        // Handle payments with proper error handling
        if (licenseFee > 0) {
            uint256 platformFee = (licenseFee * platformFeeBasisPoints) / 10000;
            uint256 licensorPayment = licenseFee - platformFee;

            // Transfer platform fee
            if (platformFee > 0) {
                // slither-disable-next-line low-level-calls
                (bool success1,) = platformFeeRecipient.call{value: platformFee}("");
                require(success1, "Platform fee transfer failed");
            }
            
            // Transfer licensor payment
            if (licensorPayment > 0) {
                // slither-disable-next-line low-level-calls
                (bool success2,) = payable(msg.sender).call{value: licensorPayment}("");
                require(success2, "Licensor payment failed");
            }
        }

        // Refund excess
        if (msg.value > licenseFee) {
            // slither-disable-next-line low-level-calls
            (bool success3,) = payable(msg.sender).call{value: msg.value - licenseFee}("");
            require(success3, "Refund failed");
        }

        emit RightsLicensed(licenseId, msg.sender, licensee, nftContract, tokenId, rightsType, licenseFee);
    }

    /**
     * @dev Revoke a rights license
     */
    function revokeRights(uint256 licenseId, string calldata reason) 
        external 
        validLicense(licenseId) 
        whenNotPaused 
    {
        RightsLicense storage license = licenses[licenseId];
        
        require(
            msg.sender == license.licensor || 
            hasRole(RIGHTS_ADMIN_ROLE, msg.sender),
            "Not authorized to revoke"
        );
        
        // slither-disable-next-line timestamp,dangerous-strict-equalities
        require(license.status == LicenseStatus.ACTIVE, "License not active");

        license.status = LicenseStatus.REVOKED;

        emit RightsRevoked(licenseId, msg.sender, reason);
    }

    /**
     * @dev Pay royalty for a license
     */
    function payRoyalty(uint256 licenseId) 
        external 
        payable 
        nonReentrant 
        validLicense(licenseId) 
        whenNotPaused 
    {
        require(msg.value > 0, "No payment provided");
        
        RightsLicense memory license = licenses[licenseId];
        // slither-disable-next-line dangerous-strict-equalities
        require(license.status == LicenseStatus.ACTIVE, "License not active");
        // slither-disable-next-line timestamp
        require(license.endTime >= block.timestamp, "License expired");

        totalRoyaltiesPaid[licenseId] += msg.value;

        // Record royalty payment
        royaltyHistory[licenseId].push(RoyaltyInfo({
            recipient: license.licensor,
            amount: msg.value,
            timestamp: block.timestamp,
            licenseId: licenseId
        }));

        emit RoyaltyPaid(licenseId, msg.sender, license.licensor, msg.value);

        // Transfer royalty with proper error handling
        // slither-disable-next-line low-level-calls
        (bool success,) = payable(license.licensor).call{value: msg.value}("");
        require(success, "Royalty transfer failed");
    }

    // View functions
    function getRightsLicense(uint256 licenseId) external view returns (RightsLicense memory) {
        return licenses[licenseId];
    }

    function isRightsHolder(
        address nftContract,
        uint256 tokenId,
        address account,
        RightsType rightsType
    ) external view returns (bool) {
        uint256[] memory licenseIds = tokenToLicenses[nftContract][tokenId];
        
        for (uint256 i = 0; i < licenseIds.length; i++) {
            RightsLicense memory license = licenses[licenseIds[i]];
            
            // slither-disable-next-line timestamp,dangerous-strict-equalities
            if (license.licensee == account && 
                license.status == LicenseStatus.ACTIVE &&
                license.rightsType == rightsType && 
                license.endTime >= block.timestamp) {
                return true;
            }
        }
        
        return false;
    }

    function isLicenseActive(uint256 licenseId) external view returns (bool) {
        RightsLicense memory license = licenses[licenseId];
        // slither-disable-next-line timestamp,dangerous-strict-equalities
        return license.status == LicenseStatus.ACTIVE && license.endTime >= block.timestamp;
    }

    function getTotalRoyaltiesPaid(uint256 licenseId) external view returns (uint256) {
        return totalRoyaltiesPaid[licenseId];
    }

    // Admin functions
    function setPlatformFee(uint256 feeBasisPoints) external onlyRole(RIGHTS_ADMIN_ROLE) {
        require(feeBasisPoints <= 1000, "Fee too high"); // Max 10%
        platformFeeBasisPoints = feeBasisPoints;
        emit PlatformFeeUpdated(feeBasisPoints);
    }

    function setBlacklistStatus(address account, bool status) external onlyRole(COMPLIANCE_OFFICER_ROLE) {
        blacklistedAddresses[account] = status;
        emit AddressBlacklisted(account, status);
    }

    function pause() external onlyRole(EMERGENCY_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(EMERGENCY_ROLE) {
        _unpause();
    }
}
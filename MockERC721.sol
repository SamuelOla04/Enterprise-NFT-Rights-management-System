// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import "@openzeppelin/contracts/access/Ownable.sol";

/**
 * @title MockERC721
 * @dev Mock ERC721 contract for testing purposes
 */
contract MockERC721 is ERC721, Ownable {
    
    // Fixed: Renamed parameters to avoid shadowing
    constructor(
        string memory name_, 
        string memory symbol_
    ) ERC721(name_, symbol_) {}

    /**
     * @dev Mint NFT for testing
     */
    function mint(address to, uint256 tokenId) external onlyOwner {
        _mint(to, tokenId);
    }

    /**
     * @dev Batch mint for testing
     */
    function batchMint(address to, uint256[] calldata tokenIds) external onlyOwner {
        for (uint256 i = 0; i < tokenIds.length; i++) {
            _mint(to, tokenIds[i]);
        }
    }
}
terraform {
  required_providers { aws = { source = "hashicorp/aws", version = "~> 5.0" } }
}
provider "aws" {
  region                      = "eu-west-2"
  access_key                  = "mock"
  secret_key                  = "mock"
  skip_credentials_validation = true
  skip_requesting_account_id  = true
  skip_metadata_api_check     = true
  skip_region_validation      = true
}

# three-tier's town, split into two modules, with a NAT so the private tiers can get out:
# "network" builds the town (VPC, subnets, gateways, route tables) and "web"
# puts the security groups and servers in it. One connection stops, in
# modules/web/main.tf -- open that file to see the red band.

module "network" {
  source   = "./modules/network"
  vpc_cidr = var.vpc_cidr
}

module "web" {
  source           = "./modules/web"
  vpc_id           = module.network.vpc_id
  vpc_cidr         = var.vpc_cidr
  public_subnet_id = module.network.public_subnet_id
  app_subnet_id    = module.network.app_subnet_id
  db_subnet_id     = module.network.db_subnet_id
  app_port         = var.app_port
}

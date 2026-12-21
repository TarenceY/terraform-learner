# ai-public-private

Prompt: "Terraform for an AWS VPC with a public and a private subnet, a NAT gateway, and an EC2 instance in each."

Source: fresh AI answer, no project context, saved unedited.
Date: 2026-12-20

Files: main.tf

---

Below is a complete Terraform configuration for a VPC with one public and one private subnet, an internet gateway, a NAT gateway, and an EC2 instance in each subnet. I wrote it from memory and did not run `terraform validate` or `plan`.

```hcl
terraform {
  required_version = ">= 1.3"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
}

provider "aws" {
  region = var.region
}

variable "region" {
  type    = string
  default = "us-east-1"
}

variable "instance_type" {
  type    = string
  default = "t3.micro"
}

variable "ssh_cidr" {
  description = "CIDR allowed to SSH to the public instance"
  type        = string
  default     = "203.0.113.0/24" # replace with your IP range
}

data "aws_availability_zones" "available" {
  state = "available"
}

data "aws_ami" "al2023" {
  most_recent = true
  owners      = ["amazon"]
  filter {
    name   = "name"
    values = ["al2023-ami-2023.*-x86_64"]
  }
}

# ---------- Networking ----------
resource "aws_vpc" "main" {
  cidr_block           = "10.0.0.0/16"
  enable_dns_support   = true
  enable_dns_hostnames = true
  tags                 = { Name = "demo-vpc" }
}

resource "aws_internet_gateway" "igw" {
  vpc_id = aws_vpc.main.id
  tags   = { Name = "demo-igw" }
}

resource "aws_subnet" "public" {
  vpc_id                  = aws_vpc.main.id
  cidr_block              = "10.0.1.0/24"
  availability_zone       = data.aws_availability_zones.available.names[0]
  map_public_ip_on_launch = true
  tags                    = { Name = "demo-public" }
}

resource "aws_subnet" "private" {
  vpc_id            = aws_vpc.main.id
  cidr_block        = "10.0.2.0/24"
  availability_zone = data.aws_availability_zones.available.names[0]
  tags              = { Name = "demo-private" }
}

resource "aws_eip" "nat" {
  domain     = "vpc"
  depends_on = [aws_internet_gateway.igw]
  tags       = { Name = "demo-nat-eip" }
}

resource "aws_nat_gateway" "nat" {
  allocation_id = aws_eip.nat.id
  subnet_id     = aws_subnet.public.id # NAT lives in the PUBLIC subnet
  depends_on    = [aws_internet_gateway.igw]
  tags          = { Name = "demo-nat" }
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.main.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.igw.id
  }
  tags = { Name = "demo-public-rt" }
}

resource "aws_route_table" "private" {
  vpc_id = aws_vpc.main.id
  route {
    cidr_block     = "0.0.0.0/0"
    nat_gateway_id = aws_nat_gateway.nat.id
  }
  tags = { Name = "demo-private-rt" }
}

resource "aws_route_table_association" "public" {
  subnet_id      = aws_subnet.public.id
  route_table_id = aws_route_table.public.id
}

resource "aws_route_table_association" "private" {
  subnet_id      = aws_subnet.private.id
  route_table_id = aws_route_table.private.id
}

# ---------- Security groups ----------
resource "aws_security_group" "public" {
  name        = "demo-public-sg"
  description = "SSH in from admin range, all out"
  vpc_id      = aws_vpc.main.id

  ingress {
    from_port   = 22
    to_port     = 22
    protocol    = "tcp"
    cidr_blocks = [var.ssh_cidr]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
  tags = { Name = "demo-public-sg" }
}

resource "aws_security_group" "private" {
  name        = "demo-private-sg"
  description = "SSH only from the public instance, all out via NAT"
  vpc_id      = aws_vpc.main.id

  ingress {
    from_port       = 22
    to_port         = 22
    protocol        = "tcp"
    security_groups = [aws_security_group.public.id]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
  tags = { Name = "demo-private-sg" }
}

# ---------- EC2 ----------
resource "aws_instance" "public" {
  ami                    = data.aws_ami.al2023.id
  instance_type          = var.instance_type
  subnet_id              = aws_subnet.public.id
  vpc_security_group_ids = [aws_security_group.public.id]
  # key_name = "your-keypair"  # needed for SSH access
  tags = { Name = "demo-public-ec2" }
}

resource "aws_instance" "private" {
  ami                    = data.aws_ami.al2023.id
  instance_type          = var.instance_type
  subnet_id              = aws_subnet.private.id
  vpc_security_group_ids = [aws_security_group.private.id]
  # key_name = "your-keypair"
  tags = { Name = "demo-private-ec2" }
}

# ---------- Outputs ----------
output "public_instance_ip" {
  value = aws_instance.public.public_ip
}

output "private_instance_ip" {
  value = aws_instance.private.private_ip
}
```

Notes:
- **NAT placement:** the NAT gateway sits in the public subnet and has an Elastic IP. The private route table sends `0.0.0.0/0` to it, so the private instance can reach out but can't be reached from the internet.
- **Instances:** both use the latest Amazon Linux 2023 AMI, found through a data source.
- **SSH access:** neither instance has `key_name` set, so uncomment it and use an existing key pair if you want SSH. The private instance accepts SSH only from the public instance's security group, so use the public one as a bastion. Alternatively, attach an SSM instance profile and skip SSH.
- **Security:** change `ssh_cidr` from its placeholder to your own IP range.
- **Cost and resilience:** the NAT gateway costs roughly $32 a month plus data charges. For production, use a NAT gateway per AZ and at least two subnets per tier. This demo uses a single AZ.
- **To run it:** `terraform init`, then `terraform plan`, then `terraform apply`.

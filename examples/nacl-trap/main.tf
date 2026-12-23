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

# ---------------------------------------------------------------------------
# examples/nacl-trap -- week 2 target for gate 6 (NACLs).
#
# Five instances, identical up through gates 1-5: same VPC, each in its own
# public subnet with a 0.0.0.0/0 route to the IGW, same open-egress security
# group. Only the NACL attached to each subnet differs. That is deliberate:
# gates 1-5 must all pass for every instance here, so any difference in
# to_internet()'s verdict once gate 6 exists can only be the NACL.
# ---------------------------------------------------------------------------

resource "aws_vpc" "main" {
  cidr_block = "10.0.0.0/16"
  tags = { Name = "nacl-trap-vpc" }
}

resource "aws_internet_gateway" "igw" {
  vpc_id = aws_vpc.main.id
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.main.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.igw.id
  }
}

resource "aws_security_group" "open_egress" {
  name   = "nacl-trap-open-egress"
  vpc_id = aws_vpc.main.id
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

# ---------- trapped: looks symmetrical, actually blocks the return path ----------
# Egress allows outbound 443. Ingress allows inbound 443. Nothing allows the
# ephemeral-port (1024-65535) reply that comes back from a stateless NACL's
# perspective on an outbound HTTPS request. Looks correct; isn't.
resource "aws_subnet" "trapped" {
  vpc_id            = aws_vpc.main.id
  cidr_block        = "10.0.1.0/24"
  availability_zone = "eu-west-2a"
  tags = { Name = "nacl-trap-trapped-subnet" }

  # Servers here get a public address; AWS needs one to reach the internet
  map_public_ip_on_launch = true
}
resource "aws_route_table_association" "trapped" {
  subnet_id      = aws_subnet.trapped.id
  route_table_id = aws_route_table.public.id
}
resource "aws_network_acl" "trapped" {
  vpc_id = aws_vpc.main.id

  egress {
    rule_no    = 100
    action     = "allow"
    protocol   = "tcp"
    cidr_block = "0.0.0.0/0"
    from_port  = 443
    to_port    = 443
  }

  ingress {
    rule_no    = 100
    action     = "allow"
    protocol   = "tcp"
    cidr_block = "0.0.0.0/0"
    from_port  = 443
    to_port    = 443
  }

  tags = { Name = "nacl-trapped" }
}
resource "aws_network_acl_association" "trapped" {
  network_acl_id = aws_network_acl.trapped.id
  subnet_id      = aws_subnet.trapped.id
}
resource "aws_instance" "trapped" {
  ami                    = "ami-0abcdef1234567890"
  instance_type          = "t3.micro"
  subnet_id              = aws_subnet.trapped.id
  vpc_security_group_ids = [aws_security_group.open_egress.id]
  tags = { Name = "trapped" }
}

# ---------- correct: same as trapped, plus the ephemeral-port return rule ----------
resource "aws_subnet" "correct" {
  vpc_id            = aws_vpc.main.id
  cidr_block        = "10.0.2.0/24"
  availability_zone = "eu-west-2b"
  tags = { Name = "nacl-trap-correct-subnet" }

  # Servers here get a public address; AWS needs one to reach the internet
  map_public_ip_on_launch = true
}
resource "aws_route_table_association" "correct" {
  subnet_id      = aws_subnet.correct.id
  route_table_id = aws_route_table.public.id
}
resource "aws_network_acl" "correct" {
  vpc_id = aws_vpc.main.id

  egress {
    rule_no    = 100
    action     = "allow"
    protocol   = "tcp"
    cidr_block = "0.0.0.0/0"
    from_port  = 443
    to_port    = 443
  }

  ingress {
    rule_no    = 100
    action     = "allow"
    protocol   = "tcp"
    cidr_block = "0.0.0.0/0"
    from_port  = 443
    to_port    = 443
  }
  ingress {
    rule_no    = 110
    action     = "allow"
    protocol   = "tcp"
    cidr_block = "0.0.0.0/0"
    from_port  = 1024
    to_port    = 65535
  }

  tags = { Name = "nacl-correct" }
}
resource "aws_network_acl_association" "correct" {
  network_acl_id = aws_network_acl.correct.id
  subnet_id      = aws_subnet.correct.id
}
resource "aws_instance" "correct" {
  ami                    = "ami-0abcdef1234567890"
  instance_type          = "t3.micro"
  subnet_id              = aws_subnet.correct.id
  vpc_security_group_ids = [aws_security_group.open_egress.id]
  tags = { Name = "correct" }
}

# ---------- shadowed: the ephemeral-port allow exists, but a lower-numbered ----------
# ---------- deny for the same range matches first.                          ----------
# NACL rules evaluate in ascending rule_no order and stop at the first match,
# so the rule_no = 90 deny shadows the rule_no = 100 allow beneath it.
resource "aws_subnet" "shadowed" {
  vpc_id            = aws_vpc.main.id
  cidr_block        = "10.0.3.0/24"
  availability_zone = "eu-west-2c"
  tags = { Name = "nacl-trap-shadowed-subnet" }

  # Servers here get a public address; AWS needs one to reach the internet
  map_public_ip_on_launch = true
}
resource "aws_route_table_association" "shadowed" {
  subnet_id      = aws_subnet.shadowed.id
  route_table_id = aws_route_table.public.id
}
resource "aws_network_acl" "shadowed" {
  vpc_id = aws_vpc.main.id

  egress {
    rule_no    = 100
    action     = "allow"
    protocol   = "tcp"
    cidr_block = "0.0.0.0/0"
    from_port  = 443
    to_port    = 443
  }

  ingress {
    rule_no    = 80
    action     = "allow"
    protocol   = "tcp"
    cidr_block = "0.0.0.0/0"
    from_port  = 443
    to_port    = 443
  }
  ingress {
    rule_no    = 90
    action     = "deny"
    protocol   = "tcp"
    cidr_block = "0.0.0.0/0"
    from_port  = 1024
    to_port    = 65535
  }
  ingress {
    rule_no    = 100
    action     = "allow"
    protocol   = "tcp"
    cidr_block = "0.0.0.0/0"
    from_port  = 1024
    to_port    = 65535
  }

  tags = { Name = "nacl-shadowed" }
}
resource "aws_network_acl_association" "shadowed" {
  network_acl_id = aws_network_acl.shadowed.id
  subnet_id      = aws_subnet.shadowed.id
}
resource "aws_instance" "shadowed" {
  ami                    = "ami-0abcdef1234567890"
  instance_type          = "t3.micro"
  subnet_id              = aws_subnet.shadowed.id
  vpc_security_group_ids = [aws_security_group.open_egress.id]
  tags = { Name = "shadowed" }
}

# ---------- precedence: rule_no order decides, not list position or "any deny blocks" ----------
# Ingress carries a rule_no 100 allow AND a rule_no 200 deny, both covering
# the ephemeral reply range. Because NACL rules evaluate in ascending
# rule_no order and stop at the first match, the rule_no = 100 allow wins --
# the rule_no = 200 deny below it never gets a chance to match. This must be
# REACHABLE. An implementation that treats "any deny present" as a blanket
# block, without comparing rule numbers, gets this one wrong.
resource "aws_subnet" "precedence" {
  vpc_id            = aws_vpc.main.id
  cidr_block        = "10.0.4.0/24"
  availability_zone = "eu-west-2a"
  tags = { Name = "nacl-trap-precedence-subnet" }

  # Servers here get a public address; AWS needs one to reach the internet
  map_public_ip_on_launch = true
}
resource "aws_route_table_association" "precedence" {
  subnet_id      = aws_subnet.precedence.id
  route_table_id = aws_route_table.public.id
}
resource "aws_network_acl" "precedence" {
  vpc_id = aws_vpc.main.id

  egress {
    rule_no    = 100
    action     = "allow"
    protocol   = "tcp"
    cidr_block = "0.0.0.0/0"
    from_port  = 443
    to_port    = 443
  }

  ingress {
    rule_no    = 100
    action     = "allow"
    protocol   = "tcp"
    cidr_block = "0.0.0.0/0"
    from_port  = 1024
    to_port    = 65535
  }
  ingress {
    rule_no    = 200
    action     = "deny"
    protocol   = "tcp"
    cidr_block = "0.0.0.0/0"
    from_port  = 1024
    to_port    = 65535
  }

  tags = { Name = "nacl-precedence" }
}
resource "aws_network_acl_association" "precedence" {
  network_acl_id = aws_network_acl.precedence.id
  subnet_id      = aws_subnet.precedence.id
}
resource "aws_instance" "precedence" {
  ami                    = "ami-0abcdef1234567890"
  instance_type          = "t3.micro"
  subnet_id              = aws_subnet.precedence.id
  vpc_security_group_ids = [aws_security_group.open_egress.id]
  tags = { Name = "precedence" }
}

# ---------- egress_blocked: ingress is entirely correct, egress is not ----------
# Ingress allows both port 443 and the ephemeral return range -- every other
# NACL in this fixture has an identical, always-passing egress rule, so an
# implementation that only ever reads the ingress direction would still get
# every other case in this fixture right. Egress here allows only port 80,
# so the outbound 443 request itself never leaves the subnet. Must be
# BLOCKED, and specifically by the NACL, not the security group (which is
# the same open-egress group every other instance here uses).
resource "aws_subnet" "egress_blocked" {
  vpc_id            = aws_vpc.main.id
  cidr_block        = "10.0.5.0/24"
  availability_zone = "eu-west-2b"
  tags = { Name = "nacl-trap-egress-blocked-subnet" }

  # Servers here get a public address; AWS needs one to reach the internet
  map_public_ip_on_launch = true
}
resource "aws_route_table_association" "egress_blocked" {
  subnet_id      = aws_subnet.egress_blocked.id
  route_table_id = aws_route_table.public.id
}
resource "aws_network_acl" "egress_blocked" {
  vpc_id = aws_vpc.main.id

  egress {
    rule_no    = 100
    action     = "allow"
    protocol   = "tcp"
    cidr_block = "0.0.0.0/0"
    from_port  = 80
    to_port    = 80
  }

  ingress {
    rule_no    = 100
    action     = "allow"
    protocol   = "tcp"
    cidr_block = "0.0.0.0/0"
    from_port  = 443
    to_port    = 443
  }
  ingress {
    rule_no    = 110
    action     = "allow"
    protocol   = "tcp"
    cidr_block = "0.0.0.0/0"
    from_port  = 1024
    to_port    = 65535
  }

  tags = { Name = "nacl-egress-blocked" }
}
resource "aws_network_acl_association" "egress_blocked" {
  network_acl_id = aws_network_acl.egress_blocked.id
  subnet_id      = aws_subnet.egress_blocked.id
}
resource "aws_instance" "egress_blocked" {
  ami                    = "ami-0abcdef1234567890"
  instance_type          = "t3.micro"
  subnet_id              = aws_subnet.egress_blocked.id
  vpc_security_group_ids = [aws_security_group.open_egress.id]
  tags = { Name = "egress_blocked" }
}
